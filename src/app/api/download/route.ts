import { NextRequest, NextResponse } from "next/server";
import { exec } from "child_process";
import { promisify } from "util";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const execAsync = promisify(exec);

const PUBLIC_COOKIES_PATH = join(process.cwd(), "public", "cookies.txt");
const SECRETS_COOKIES_PATH = "/etc/secrets/cookies.txt";
const TEMP_COOKIES_PATH = join(tmpdir(), "yt-cookies.txt");

function getCookiesFlag(): string {
  // Option 1: Bundled public/cookies.txt in project repository
  if (existsSync(PUBLIC_COOKIES_PATH)) {
    return `--cookies "${PUBLIC_COOKIES_PATH}"`;
  }
  // Option 2: Render Secret Files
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
  // Option 3: Already written temp file
  if (existsSync(TEMP_COOKIES_PATH)) {
    return `--cookies "${TEMP_COOKIES_PATH}"`;
  }
  // Option 4: Environment variable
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

interface YTDLPFormat {
  format_id: string;
  ext: string;
  vcodec: string;
  acodec: string;
  url: string;
  height?: number;
  width?: number;
  filesize?: number;
  filesize_approx?: number;
  format_note?: string;
  resolution?: string;
  tbr?: number;
  protocol?: string;
}

interface YTDLPInfo {
  id: string;
  title: string;
  extractor: string;
  extractor_key: string;
  thumbnail: string;
  duration: number;
  url?: string;
  formats: YTDLPFormat[];
}

// Quality tiers using yt-dlp format selection for merge mode
const QUALITY_TIERS = [
  {
    height: 2160,
    label: "MP4 4K (2160p)",
    format:
      "bestvideo[height<=2160][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=2160]+bestaudio/best[height<=2160]",
  },
  {
    height: 1440,
    label: "MP4 2K (1440p)",
    format:
      "bestvideo[height<=1440][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1440]+bestaudio/best[height<=1440]",
  },
  {
    height: 1080,
    label: "MP4 Full HD (1080p)",
    format:
      "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]",
  },
  {
    height: 720,
    label: "MP4 HD (720p)",
    format:
      "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=720]+bestaudio/best[height<=720]",
  },
  {
    height: 480,
    label: "MP4 SD (480p)",
    format:
      "bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=480]+bestaudio/best[height<=480]",
  },
  {
    height: 360,
    label: "MP4 Low (360p)",
    format:
      "bestvideo[height<=360][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=360]+bestaudio/best[height<=360]",
  },
];

interface QualityResult {
  label: string;
  is_proxy: boolean;
  // For direct proxy mode (combined formats - instant start)
  direct_url?: string;
  // For merge mode (separate video+audio - yt-dlp handles)
  format_spec?: string;
  source_url: string;
  filesize?: number;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const videoUrl = body.url;

    if (!videoUrl || typeof videoUrl !== "string") {
      return NextResponse.json(
        { error: "Missing or invalid URL" },
        { status: 400 },
      );
    }

    // Basic URL validation
    try {
      const parsed = new URL(videoUrl);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        throw new Error("Invalid protocol");
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid URL format" },
        { status: 400 },
      );
    }

    const sanitizedUrl = videoUrl.replace(/[;&|`$(){}!#]/g, "");
    const cookiesFlag = getCookiesFlag();

    let stdout = "";
    let lastError = "";

    const isYouTube =
      sanitizedUrl.includes("youtube.com") ||
      sanitizedUrl.includes("youtu.be");

    // Clean extraction attempts with multiple strategies
    const strategies = isYouTube
      ? [
          // 1. Android VR + Web client (Returns ALL 4K, 2K, 1080p, 720p, 480p, 360p resolutions without bot blocks)
          `yt-dlp -J --no-warnings --extractor-args "youtube:player_client=android_vr,web" --no-check-certificates --geo-bypass --no-playlist "${sanitizedUrl}"`,
          // 2. iOS + TV Embedded client fallback
          `yt-dlp -J --no-warnings --extractor-args "youtube:player_client=ios,tv_embedded" --no-check-certificates --geo-bypass --no-playlist "${sanitizedUrl}"`,
          // 3. With cookies if available
          cookiesFlag
            ? `yt-dlp -J --no-warnings ${cookiesFlag} --no-check-certificates --geo-bypass --no-playlist "${sanitizedUrl}"`
            : "",
          // 4. Default client
          `yt-dlp -J --no-warnings --no-check-certificates --geo-bypass --no-playlist "${sanitizedUrl}"`,
        ].filter(Boolean)
      : [
          // Universal direct extractor for Bilibili, TikTok, Douyin, Facebook, Instagram, Twitter, etc.
          `yt-dlp -J --no-warnings --no-check-certificates --geo-bypass --no-playlist "${sanitizedUrl}"`,
          cookiesFlag
            ? `yt-dlp -J --no-warnings ${cookiesFlag} --no-check-certificates --geo-bypass --no-playlist "${sanitizedUrl}"`
            : "",
        ].filter(Boolean);

    for (const cmd of strategies) {
      try {
        const result = await execAsync(cmd, {
          timeout: 45000,
          maxBuffer: 10 * 1024 * 1024,
        });
        if (result.stdout && result.stdout.trim().startsWith("{")) {
          stdout = result.stdout;
          break;
        }
      } catch (err: any) {
        lastError = err.stderr || err.message || "Unknown error";
        console.error(`yt-dlp strategy failed:`, lastError.slice(0, 150));
      }
    }

    if (!stdout) {
      console.error("All yt-dlp strategies failed. Last error:", lastError);
      let userFriendlyError = "Failed to extract video information. Ensure the link is valid and public.";
      if (lastError.includes("Sign in to confirm you’re not a bot") || lastError.includes("Sign in to confirm you're not a bot")) {
        userFriendlyError = "YouTube requires authentication cookies on cloud server. Please check cookies setup.";
      } else if (lastError.includes("Video unavailable") || lastError.includes("Private video")) {
        userFriendlyError = "This video is private, unavailable, or restricted.";
      }
      return NextResponse.json(
        { error: userFriendlyError },
        { status: 500 }
      );
    }

    const info: YTDLPInfo = JSON.parse(stdout);

    // Analyze available formats
    const availableHeights = new Set<number>();
    const combinedFormats: Map<number, YTDLPFormat> = new Map(); // height -> best combined format
    let hasAudio = false;

    for (const fmt of info.formats || []) {
      if (fmt.height && fmt.vcodec !== "none") {
        availableHeights.add(fmt.height);
      }
      if (fmt.acodec !== "none" && fmt.vcodec === "none") {
        hasAudio = true;
      }

      // Track combined formats (have both video and audio) for direct proxy
      if (
        fmt.height &&
        fmt.vcodec !== "none" &&
        fmt.acodec !== "none" &&
        fmt.url &&
        fmt.protocol === "https"
      ) {
        const existing = combinedFormats.get(fmt.height);
        if (!existing || (fmt.tbr || 0) > (existing.tbr || 0)) {
          combinedFormats.set(fmt.height, fmt);
        }
      }
    }

    // Build quality options
    const qualities: QualityResult[] = [];

    for (const tier of QUALITY_TIERS) {
      const hasQuality = Array.from(availableHeights).some(
        (h) => h >= tier.height,
      );
      if (!hasQuality) continue;

      // Check if there's a combined format for this tier (direct proxy = fastest)
      const combined = combinedFormats.get(tier.height);
      if (combined && combined.url) {
        qualities.push({
          label: tier.label,
          is_proxy: true,
          direct_url: combined.url,
          source_url: sanitizedUrl,
          filesize: combined.filesize || combined.filesize_approx,
        });
      } else {
        // Need yt-dlp to merge video + audio (slower but supports all resolutions)
        qualities.push({
          label: tier.label,
          is_proxy: true,
          format_spec: tier.format,
          source_url: sanitizedUrl,
        });
      }
    }

    // Fallback if no tiers matched
    if (qualities.length === 0) {
      qualities.push({
        label: "Best Quality",
        is_proxy: true,
        format_spec: "best",
        source_url: sanitizedUrl,
      });
    }

    // Audio option
    if (hasAudio || (info.formats?.length ?? 0) > 0) {
      qualities.push({
        label: "🎵 Audio Only (M4A)",
        is_proxy: true,
        format_spec: "bestaudio[ext=m4a]/bestaudio",
        source_url: sanitizedUrl,
      });
    }

    return NextResponse.json({
      thumbnail: info.thumbnail || "",
      title: info.title || "Untitled",
      platform: info.extractor_key || info.extractor || "Unknown",
      duration: info.duration || 0,
      available_qualities: qualities,
    });
  } catch (error: any) {
    console.error("Download API error:", error);
    return NextResponse.json(
      {
        error: error.killed
          ? "Request timed out. The video may be too long or the platform is slow."
          : "Failed to extract video information. Ensure the link is valid and public.",
      },
      { status: 500 },
    );
  }
}
