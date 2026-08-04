"use client";

import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useTheme } from "next-themes";
import {
  Download,
  Link2,
  Moon,
  Sun,
  X,
  CirclePlay,
  Hash,
  Camera,
  Globe,
  Music2,
  Video,
  Loader2,
  CheckCircle2,
  AlertCircle,
  HardDriveDownload,
  Zap,
} from "lucide-react";

type QualityOption = {
  label: string;
  is_proxy: boolean;
  direct_url?: string;
  format_spec?: string;
  source_url: string;
  filesize?: number;
};

type VideoInfo = {
  thumbnail: string;
  title: string;
  platform: string;
  duration: number;
  available_qualities: QualityOption[];
};

export default function Home() {
  const [url, setUrl] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [videoInfo, setVideoInfo] = useState<VideoInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloadingIdx, setDownloadingIdx] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);
  const { theme, setTheme } = useTheme();

  useEffect(() => setMounted(true), []);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      setUrl(text);
    } catch (err) {
      console.error("Failed to read clipboard", err);
    }
  };

  const formatDuration = (seconds: number) => {
    if (!seconds) return "Unknown";
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0)
      return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const formatFileSize = (bytes?: number) => {
    if (!bytes) return "";
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    if (bytes < 1024 * 1024 * 1024)
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  };

  const handleDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url) return;

    setIsLoading(true);
    setError(null);
    setVideoInfo(null);

    try {
      const res = await fetch("/api/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });

      const data = await res.json();
      if (!res.ok)
        throw new Error(data.error || "Failed to fetch video information");
      setVideoInfo(data);
    } catch (err: any) {
      setError(err.message || "An unexpected error occurred.");
    } finally {
      setIsLoading(false);
    }
  };

  const initiateDownload = async (option: QualityOption, idx: number) => {
    if (downloadingIdx !== null) return;
    setDownloadingIdx(idx);

    try {
      const isAudio = option.label.includes("Audio");
      const ext = isAudio ? "m4a" : "mp4";
      const safeTitle =
        videoInfo?.title?.replace(/[^\w\s-]/g, "").trim() || "video";

      let proxyUrl: string;

      if (option.direct_url) {
        // Direct proxy mode — instant streaming, no yt-dlp needed
        const b64 = typeof window !== "undefined" ? btoa(unescape(encodeURIComponent(option.direct_url))) : "";
        proxyUrl = `/api/proxy?mode=direct&b64url=${encodeURIComponent(b64)}&source=${encodeURIComponent(option.source_url)}&title=${encodeURIComponent(safeTitle)}`;
      } else {
        // Merge mode — yt-dlp downloads + merges video+audio
        proxyUrl = `/api/proxy?mode=merge&format=${encodeURIComponent(option.format_spec || "best")}&source=${encodeURIComponent(option.source_url)}&title=${encodeURIComponent(safeTitle)}`;
      }

      // Try File System Access API for "Save As" dialog
      if ("showSaveFilePicker" in window) {
        try {
          const fileHandle = await (window as any).showSaveFilePicker({
            suggestedName: `${safeTitle}.${ext}`,
            types: [
              {
                description: isAudio ? "Audio file" : "Video file",
                accept: isAudio
                  ? { "audio/mp4": [".m4a"] }
                  : { "video/mp4": [".mp4"] },
              },
            ],
          });

          const response = await fetch(proxyUrl);
          if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error || "Download failed");
          }

          const writable = await fileHandle.createWritable();
          await response.body?.pipeTo(writable);
          return;
        } catch (err: any) {
          if (err.name === "AbortError") return;
          console.warn("File System Access API failed, using fallback:", err);
        }
      }

      // Fallback: regular download via anchor tag
      const a = document.createElement("a");
      a.href = proxyUrl;
      a.download = `${safeTitle}.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch (err: any) {
      setError(err.message || "Download failed");
    } finally {
      setTimeout(() => setDownloadingIdx(null), 2000);
    }
  };

  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-8 relative overflow-hidden">
      {/* Theme Toggler */}
      <button
        onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        className="absolute top-6 right-6 p-3 rounded-full glass hover:bg-white/20 transition-colors z-50 shadow-lg"
      >
        {mounted && (theme === "dark" ? <Sun size={24} /> : <Moon size={24} />)}
      </button>

      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-3xl flex flex-col items-center gap-8 z-10"
      >
        {/* Header */}
        <div className="text-center space-y-4">
          <motion.div
            initial={{ scale: 0.8 }}
            animate={{ scale: 1 }}
            transition={{ type: "spring", bounce: 0.5 }}
            className="w-20 h-20 mx-auto bg-gradient-to-br from-indigo-500 to-purple-600 rounded-2xl flex items-center justify-center shadow-xl shadow-purple-500/30"
          >
            <Download className="text-white w-10 h-10" />
          </motion.div>
          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-gray-900 to-gray-600 dark:from-white dark:to-gray-300 drop-shadow-sm">
            Social Video Downloader
          </h1>
          <p className="text-lg text-gray-700 dark:text-gray-200 max-w-xl mx-auto font-medium">
            Paste a link and download high-quality videos instantly. No login.
            No ads. Just speed.
          </p>
        </div>

        {/* Input Card */}
        <form onSubmit={handleDownload} className="w-full">
          <div className="glass p-2 sm:p-4 rounded-3xl w-full flex flex-col sm:flex-row items-center gap-3 sm:gap-4 shadow-2xl relative overflow-hidden">
            <div className="absolute inset-0 bg-white/40 dark:bg-black/20 pointer-events-none" />
            <div className="relative flex-1 flex items-center w-full bg-white/50 dark:bg-black/40 rounded-2xl px-4 py-3 sm:py-4 border border-white/20 shadow-inner">
              <Link2 className="text-gray-500 dark:text-gray-400 mr-3" />
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Paste TikTok, Instagram, YouTube link here..."
                className="w-full bg-transparent border-none outline-none text-gray-900 dark:text-white placeholder:text-gray-500 dark:placeholder:text-gray-400 text-lg sm:text-xl font-medium"
                required
              />
              {url && (
                <button
                  type="button"
                  onClick={() => setUrl("")}
                  className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full transition-colors ml-2"
                >
                  <X size={18} className="text-gray-500" />
                </button>
              )}
            </div>

            <div className="flex w-full sm:w-auto gap-2 z-10">
              <button
                type="button"
                onClick={handlePaste}
                className="px-6 py-4 rounded-2xl bg-white/30 dark:bg-white/10 hover:bg-white/50 dark:hover:bg-white/20 transition-colors font-semibold text-gray-900 dark:text-white border border-white/20 shadow-sm flex-1 sm:flex-none whitespace-nowrap"
              >
                Paste
              </button>
              <button
                type="submit"
                disabled={isLoading || !url}
                className="px-8 py-4 rounded-2xl bg-gray-900 dark:bg-white hover:bg-gray-800 dark:hover:bg-gray-100 text-white dark:text-black transition-all font-bold shadow-xl shadow-gray-900/20 dark:shadow-white/20 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center min-w-[140px] flex-1 sm:flex-none"
              >
                {isLoading ? <Loader2 className="animate-spin" /> : "Download"}
              </button>
            </div>
          </div>
        </form>

        {/* Supported Platforms */}
        <div className="flex flex-wrap justify-center gap-6 opacity-60">
          <CirclePlay className="w-8 h-8" />
          <Hash className="w-8 h-8" />
          <Camera className="w-8 h-8" />
          <Globe className="w-8 h-8" />
          <Music2 className="w-8 h-8" />
          <Video className="w-8 h-8" />
        </div>

        {/* Results */}
        <div className="w-full">
          <AnimatePresence mode="wait">
            {isLoading && (
              <motion.div
                key="loading"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="w-full glass p-8 rounded-3xl flex flex-col items-center justify-center gap-4 border border-white/20"
              >
                <div className="relative">
                  <div className="w-16 h-16 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin"></div>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <Download className="w-6 h-6 text-indigo-600 animate-pulse" />
                  </div>
                </div>
                <p className="text-lg font-medium animate-pulse">
                  Extracting highest quality video...
                </p>
              </motion.div>
            )}

            {error && !isLoading && (
              <motion.div
                key="error"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                className="w-full glass bg-red-500/10 border-red-500/30 p-6 rounded-3xl flex items-start gap-4"
              >
                <AlertCircle className="text-red-500 mt-1 flex-shrink-0" />
                <div>
                  <h3 className="text-red-500 font-bold text-lg">
                    Extraction Failed
                  </h3>
                  <p className="text-red-600/80 dark:text-red-400 mt-1">
                    {error}
                  </p>
                </div>
              </motion.div>
            )}

            {videoInfo && !isLoading && !error && (
              <motion.div
                key="result"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className="w-full glass p-6 rounded-3xl border border-white/20 flex flex-col md:flex-row gap-8 shadow-2xl"
              >
                {/* Thumbnail */}
                <div className="w-full md:w-1/2 aspect-video rounded-2xl overflow-hidden relative shadow-lg bg-black/10 group">
                  {videoInfo.thumbnail ? (
                    <img
                      src={videoInfo.thumbnail}
                      alt={videoInfo.title}
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Video className="w-12 h-12 opacity-20" />
                    </div>
                  )}
                  <div className="absolute bottom-3 right-3 bg-black/70 text-white text-xs px-2 py-1 rounded-md font-mono backdrop-blur-md">
                    {formatDuration(videoInfo.duration)}
                  </div>
                </div>

                {/* Info & Downloads */}
                <div className="w-full md:w-1/2 flex flex-col">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="px-3 py-1 rounded-full bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-xs font-bold uppercase tracking-wider">
                      {videoInfo.platform || "Video"}
                    </span>
                    <CheckCircle2 className="w-4 h-4 text-green-500" />
                  </div>

                  <h2 className="text-xl sm:text-2xl font-extrabold line-clamp-2 mb-4 text-slate-900 dark:text-white drop-shadow-sm leading-snug">
                    {videoInfo.title || "Untitled Video"}
                  </h2>

                  <div className="flex flex-col gap-2">
                    <p className="text-xs font-bold text-indigo-600 dark:text-indigo-300 uppercase tracking-widest mb-1">
                      Available Downloads
                    </p>
                    {videoInfo.available_qualities.map((option, idx) => {
                      const isDownloading = downloadingIdx === idx;
                      const isAudio = option.label.includes("Audio");
                      const isDirect = !!option.direct_url;

                      return (
                        <button
                          key={idx}
                          onClick={() => initiateDownload(option, idx)}
                          disabled={isDownloading}
                          className={`group relative w-full overflow-hidden rounded-xl font-semibold py-3 px-5 flex items-center justify-between transition-all shadow-md hover:shadow-lg disabled:opacity-70 ${
                            isAudio
                              ? "bg-emerald-600 hover:bg-emerald-700 text-white hover:shadow-emerald-500/40"
                              : "bg-indigo-600 hover:bg-indigo-700 text-white hover:shadow-indigo-500/40"
                          }`}
                        >
                          <div className="absolute inset-0 bg-white/20 transform -skew-x-12 -translate-x-full group-hover:translate-x-full transition-transform duration-700 ease-out"></div>
                          <span className="relative z-10 flex items-center gap-3 text-sm">
                            {isDownloading ? (
                              <Loader2 size={18} className="animate-spin" />
                            ) : (
                              <HardDriveDownload size={18} />
                            )}
                            <span>
                              {isDownloading ? "Downloading..." : option.label}
                            </span>
                            {option.filesize && !isDownloading && (
                              <span className="text-xs opacity-70">
                                ({formatFileSize(option.filesize)})
                              </span>
                            )}
                          </span>
                          <span className="relative z-10 flex items-center gap-1.5 text-xs bg-black/20 px-2.5 py-0.5 rounded-full">
                            {isDirect && !isAudio && (
                              <Zap size={12} className="text-yellow-300" />
                            )}
                            {isDirect ? "Instant" : "Save As"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </main>
  );
}
