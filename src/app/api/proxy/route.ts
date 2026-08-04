import { NextRequest } from "next/server";
import { exec, spawn } from "child_process";
import { promisify } from "util";
import {
  createReadStream,
  unlinkSync,
  existsSync,
  statSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
} from "fs";
import { join } from "path";
import { randomUUID } from "crypto";
import { tmpdir } from "os";

const execAsync = promisify(exec);

const PUBLIC_COOKIES_PATH = join(process.cwd(), "public", "cookies.txt");
const SECRETS_COOKIES_PATH = "/etc/secrets/cookies.txt";
const TEMP_COOKIES_PATH = join(tmpdir(), "yt-cookies.txt");

function getCookiesFlag(): string {
  if (existsSync(PUBLIC_COOKIES_PATH)) {
    return `--cookies "${PUBLIC_COOKIES_PATH}"`;
  }
  if (existsSync(SECRETS_COOKIES_PATH)) {
    try {
      const content = readFileSync(SECRETS_COOKIES_PATH, "utf-8");
      if (content && content.trim().length > 10) {
        writeFileSync(TEMP_COOKIES_PATH, content, "utf-8");
        return `--cookies "${TEMP_COOKIES_PATH}"`;
      }
    } catch (e) {
      console.error("Failed to read /etc/secrets/cookies.txt:", e);
    }
  }
  if (existsSync(TEMP_COOKIES_PATH)) {
    return `--cookies "${TEMP_COOKIES_PATH}"`;
  }
  const cookiesEnv = process.env.YOUTUBE_COOKIES;
  if (cookiesEnv && cookiesEnv.trim().length > 10) {
    try {
      writeFileSync(TEMP_COOKIES_PATH, cookiesEnv, "utf-8");
      return `--cookies "${TEMP_COOKIES_PATH}"`;
    } catch (e) {
      console.error("Failed to write cookies file:", e);
    }
  }
  return "";
}

export async function GET(request: NextRequest) {
  const mode = request.nextUrl.searchParams.get("mode"); // "direct" or "merge"
  const b64Url = request.nextUrl.searchParams.get("b64url");
  let directUrl = request.nextUrl.searchParams.get("url");

  if (b64Url) {
    try {
      directUrl = Buffer.from(b64Url, "base64").toString("utf-8");
    } catch {
      directUrl = request.nextUrl.searchParams.get("url");
    }
  } else if (directUrl && request.url.includes("&source=")) {
    // Full URL extraction for complex CDN URLs (Bilibili/TikTok) with internal & params
    const rawReqUrl = request.url;
    const urlStart = rawReqUrl.indexOf("url=") + 4;
    const sourceStart = rawReqUrl.indexOf("&source=");
    if (urlStart > 3 && sourceStart > urlStart) {
      directUrl = decodeURIComponent(rawReqUrl.slice(urlStart, sourceStart));
    }
  }

  const formatSpec = request.nextUrl.searchParams.get("format");
  const sourceUrl = request.nextUrl.searchParams.get("source");
  const title = request.nextUrl.searchParams.get("title") || "video";

  const safeTitle =
    title
      .replace(
        /[^a-zA-Z0-9_\-\s\u00C0-\u024F\u1E00-\u1EFF\u3000-\u9FFF\uAC00-\uD7AF]/g,
        "",
      )
      .trim() || "video";

  // ─── MODE 1: Direct URL proxy (fastest - no yt-dlp needed) ───
  if (mode === "direct" && directUrl) {
    try {
      let refererHeader = sourceUrl || "https://www.youtube.com/";
      if (sourceUrl) {
        if (sourceUrl.includes("bilibili.com")) refererHeader = "https://www.bilibili.com/";
        else if (sourceUrl.includes("tiktok.com") || sourceUrl.includes("douyin.com")) refererHeader = "https://www.tiktok.com/";
        else if (sourceUrl.includes("facebook.com") || sourceUrl.includes("fb.watch")) refererHeader = "https://www.facebook.com/";
        else if (sourceUrl.includes("instagram.com")) refererHeader = "https://www.instagram.com/";
        else if (sourceUrl.includes("twitter.com") || sourceUrl.includes("x.com")) refererHeader = "https://x.com/";
      }

      const upstream = await fetch(directUrl, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Referer: refererHeader,
        },
      });

      if (!upstream.ok) {
        return new Response(
          JSON.stringify({ error: `Upstream returned ${upstream.status}` }),
          { status: 502, headers: { "Content-Type": "application/json" } },
        );
      }

      const headers = new Headers();
      headers.set(
        "Content-Disposition",
        `attachment; filename="${safeTitle}.mp4"`,
      );
      headers.set(
        "Content-Type",
        upstream.headers.get("content-type") || "video/mp4",
      );
      const cl = upstream.headers.get("content-length");
      if (cl) headers.set("Content-Length", cl);

      return new Response(upstream.body, { status: 200, headers });
    } catch (error: any) {
      console.error("[proxy] Direct proxy error:", error.message);
      return new Response(
        JSON.stringify({ error: "Direct download failed: " + error.message }),
        { status: 500, headers: { "Content-Type": "application/json" } },
      );
    }
  }

  // ─── MODE 2: yt-dlp merge download (for split video+audio streams) ───
  if (!formatSpec || !sourceUrl) {
    return new Response(
      JSON.stringify({ error: "Missing format or source URL" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const sanitizedUrl = sourceUrl.replace(/[;&|`$(){}!#]/g, "");
  const sanitizedFormat = formatSpec.replace(/[;&|`$(){}!#]/g, "");
  const isAudio =
    sanitizedFormat.includes("bestaudio") &&
    !sanitizedFormat.includes("bestvideo");
  const ext = isAudio ? "m4a" : "mp4";

  const tempId = randomUUID();
  const tempDir = join(tmpdir(), "svd-downloads");
  const tempFile = join(tempDir, `${tempId}.${ext}`);

  try {
    if (!existsSync(tempDir)) {
      mkdirSync(tempDir, { recursive: true });
    }

    const mergeFlag = isAudio ? "" : "--merge-output-format mp4";

    // ── Optimized yt-dlp command for speed ──
    // --concurrent-fragments 4 : Download 4 fragments in parallel (huge speedup)
    // --no-part              : Write directly to output file (no .part files)
    // --buffer-size 16K      : Larger buffer for faster throughput
    // --retries 3            : Retry failed fragments
    // --fragment-retries 3   : Retry failed fragment downloads
    const cookiesFlag = getCookiesFlag();
    const cmd = [
      "yt-dlp",
      `-f "${sanitizedFormat}"`,
      mergeFlag,
      "--concurrent-fragments 16",
      "--buffer-size 1M",
      "--http-chunk-size 10M",
      "--no-mtime",
      '--postprocessor-args "ffmpeg:-c:v copy -c:a copy"',
      "--retries 5",
      "--fragment-retries 5",
      '--extractor-args "youtube:player_client=android_vr,web"',
      cookiesFlag,
      "--no-check-certificates",
      "--geo-bypass",
      "--no-warnings",
      "--no-playlist",
      `-o "${tempFile}"`,
      `"${sanitizedUrl}"`,
    ]
      .filter(Boolean)
      .join(" ");

    console.log(
      `[proxy] Starting optimized download: format=${sanitizedFormat}`,
    );
    const startTime = Date.now();

    await execAsync(cmd, {
      timeout: 10 * 60 * 1000, // 10 minutes for long videos
      maxBuffer: 50 * 1024 * 1024, // 50MB buffer for yt-dlp output
    });

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[proxy] Download completed in ${elapsed}s`);

    // Check if file was created (yt-dlp may use a different extension after merge)
    let finalFile = tempFile;
    if (!existsSync(tempFile)) {
      const possibleExts = ["mp4", "mkv", "webm", "m4a", "mp3", "opus"];
      for (const possibleExt of possibleExts) {
        const candidate = join(tempDir, `${tempId}.${possibleExt}`);
        if (existsSync(candidate)) {
          finalFile = candidate;
          break;
        }
      }
      if (!existsSync(finalFile)) {
        return new Response(
          JSON.stringify({ error: "Download failed. File was not created." }),
          { status: 500, headers: { "Content-Type": "application/json" } },
        );
      }
    }

    // Stream the file to the client
    const stat = statSync(finalFile);
    const contentType = isAudio ? "audio/mp4" : "video/mp4";
    const nodeStream = createReadStream(finalFile, {
      highWaterMark: 256 * 1024, // 256KB chunks for faster streaming
    });

    const webStream = new ReadableStream({
      start(controller) {
        nodeStream.on("data", (chunk) => {
          controller.enqueue(new Uint8Array(chunk));
        });
        nodeStream.on("end", () => {
          controller.close();
          try {
            unlinkSync(finalFile);
          } catch {}
        });
        nodeStream.on("error", (err) => {
          controller.error(err);
          try {
            unlinkSync(finalFile);
          } catch {}
        });
      },
      cancel() {
        nodeStream.destroy();
        try {
          unlinkSync(finalFile);
        } catch {}
      },
    });

    const headers = new Headers();
    headers.set(
      "Content-Disposition",
      `attachment; filename="${safeTitle}.${ext}"`,
    );
    headers.set("Content-Type", contentType);
    headers.set("Content-Length", String(stat.size));

    return new Response(webStream, { status: 200, headers });
  } catch (error: any) {
    console.error("[proxy] Download error:", error.message);
    try {
      if (existsSync(tempFile)) unlinkSync(tempFile);
    } catch {}

    return new Response(
      JSON.stringify({
        error: error.killed
          ? "Download timed out. Try a lower quality or shorter video."
          : "Download failed. " +
            (error.stderr?.slice(0, 200) || error.message),
      }),
      { status: 500, headers: { "Content-Type": "application/json" } },
    );
  }
}
