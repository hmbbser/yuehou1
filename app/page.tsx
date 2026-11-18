"use client";

import { ClipboardEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { MediaList } from "@/components/MediaList";
import { LinkQrCode, QrCodeIcon } from "@/components/LinkQrCode";
import { LogoMark } from "@/components/LogoMark";
import { readSettings, settingsChangeEvent } from "@/components/SettingsPanel";
import { Shell } from "@/components/Shell";
import { encryptWithPassword } from "@/lib/client-crypto";
import { packSecretContent, SecretImage, SecretVideo } from "@/lib/secret-content";
import { siteName } from "@/lib/site";
import { estimateSecretRequestBytes, formatFileSize, MediaStorage, UploadLimits } from "@/lib/upload-limits";

type ExpiryValue = "300" | "custom" | "never";
type QuoteSource = "default" | "hitokoto";

type CreateResponse =
  | { ok: true; code: string; url: string; path: string }
  | { ok: false; error: string };

type MediaUploadInitResponse =
  | {
      ok: true;
      chunkSize: number;
      media: SecretVideo;
      uploadId: string;
      uploadToken: string;
    }
  | { ok: false; error: string };

type UploadProgress = {
  fileName: string;
  loaded: number;
  total: number;
};

const expiryOptions: Array<{ label: string; value: ExpiryValue; hint: string }> = [
  { label: "5 分钟", value: "300", hint: "快速销毁" },
  { label: "自定义", value: "custom", hint: "按分钟" },
  { label: "无限期", value: "never", hint: "待读取" },
];
const maxOriginalImageBytes = 8 * 1024 * 1024;
const maxStoredImageBytes = 700 * 1024;
const maxImageSide = 1280;

const fallbackQuotes = [
  { text: "黑色世界唯有东方的曙光。", author: "佚名" },
  { text: "我该如何顺利地到达山顶？放弃思考，专注攀登！", author: "尼采" },
  { text: "保持热爱，奔赴下一场山海。", author: "佚名" },
  { text: "答案在风里，也在你继续写下去的手里。", author: "佚名" },
  { text: "把秘密交给火，把明天交给自己。", author: "佚名" },
  { text: "慢慢来，比较快。", author: "佚名" },
  { text: "愿你穿过夜色，仍有轻盈的心。", author: "佚名" },
  { text: "要么庸俗，要么孤独。", author: "叔本华" },
  { text: "凡是过往，皆为序章。", author: "莎士比亚" },
  { text: "凌晨四点钟，看到海棠花未眠。", author: "川端康成" },
  { text: "世界以痛吻我，要我报之以歌。", author: "泰戈尔" },
  { text: "吹灭读书灯，一身都是月。", author: "孙玉石" },
  { text: "人生天地间，忽如远行客。", author: "古诗十九首" },
  { text: "山中何事？松花酿酒，春水煎茶。", author: "张可久" },
  { text: "款款独行，才不致倾溢。", author: "木心" },
  { text: "迷途漫漫，终有一归。", author: "米兰·昆德拉" },
  { text: "人间枝头，各自乘流。", author: "佚名" },
  { text: "万物皆有裂痕，那是光进来的地方。", author: "莱昂纳德·科恩" },
];

function formatQuote(text: string, author?: string | null) {
  const cleanText = text.trim();
  const cleanAuthor = author?.trim();

  return cleanAuthor ? `「${cleanText}」 —— ${cleanAuthor}` : `「${cleanText}」`;
}

function getFallbackQuote(rememberRecent = true) {
  const recent = getRecentQuotes();
  const candidates = fallbackQuotes.filter((quote) => !recent.includes(quote.text));
  const pool = candidates.length > 0 ? candidates : fallbackQuotes;
  const quote = pool[Math.floor(Math.random() * pool.length)];

  const formatted = formatQuote(quote.text, quote.author);

  if (rememberRecent) {
    rememberQuote(formatted);
  }

  return formatted;
}

function getQuoteText(quote: string) {
  return quote.replace(/^「/, "").split("」")[0]?.trim() || quote;
}

function getRecentQuotes() {
  if (typeof window === "undefined") return [];

  try {
    return JSON.parse(localStorage.getItem("recent-quotes") || "[]") as string[];
  } catch {
    return [];
  }
}

function rememberQuote(quote: string) {
  const text = getQuoteText(quote);
  const nextRecent = [text, ...getRecentQuotes().filter((item) => item !== text)].slice(0, 8);

  localStorage.setItem("recent-quotes", JSON.stringify(nextRecent));
}

function readFileAsDataUrl(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();

    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("无法读取图片，文件可能损坏或格式不受支持。"));
    image.src = src;
  });
}

async function imageBlobFromCanvas(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("图片压缩失败。"));
        }
      },
      "image/jpeg",
      quality,
    );
  });
}

async function prepareImage(file: File): Promise<SecretImage> {
  if (!file.type.startsWith("image/")) {
    throw new Error("请选择图片文件。");
  }

  if (file.size > maxOriginalImageBytes) {
    throw new Error("图片太大，请选择 8 MB 以内的图片。");
  }

  const sourceUrl = URL.createObjectURL(file);

  try {
    const image = await loadImage(sourceUrl);
    const scale = Math.min(1, maxImageSide / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("当前浏览器不支持图片压缩。");
    }

    canvas.width = width;
    canvas.height = height;
    context.drawImage(image, 0, 0, width, height);

    let blob = await imageBlobFromCanvas(canvas, 0.82);

    if (blob.size > maxStoredImageBytes) {
      blob = await imageBlobFromCanvas(canvas, 0.68);
    }

    if (blob.size > maxStoredImageBytes) {
      throw new Error("图片压缩后仍然太大，请换一张更小的图片。");
    }

    return {
      dataUrl: await readFileAsDataUrl(blob),
      height,
      name: file.name,
      size: blob.size,
      type: "image/jpeg",
      width,
    };
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

function uploadChunk(
  url: string,
  blob: Blob,
  token: string,
  offset: number,
  onProgress: (loaded: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();

    request.open("PUT", url);
    request.setRequestHeader("x-upload-token", token);
    request.setRequestHeader("x-upload-offset", String(offset));
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(offset + event.loaded);
      }
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) {
        resolve();
      } else {
        try {
          const data = JSON.parse(request.responseText) as { error?: string };

          reject(new Error(data.error || "视频上传失败。"));
        } catch {
          reject(new Error("视频上传失败。"));
        }
      }
    };
    request.onerror = () => reject(new Error("视频上传失败，请检查网络。"));
    request.send(blob);
  });
}

function getMediaFilesFromClipboard(data: DataTransfer) {
  const itemFiles = Array.from(data.items)
    .filter((item) => item.kind === "file" && (item.type.startsWith("image/") || item.type.startsWith("video/")))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file));

  if (itemFiles.length > 0) {
    return itemFiles;
  }

  return Array.from(data.files).filter((file) => file.type.startsWith("image/") || file.type.startsWith("video/"));
}

export default function HomePage() {
  const [secret, setSecret] = useState("");
  const [password, setPassword] = useState("");
  const [expiry, setExpiry] = useState<ExpiryValue>("300");
  const [customMinutes, setCustomMinutes] = useState("30");
  const [resultUrl, setResultUrl] = useState("");
  const [status, setStatus] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showAutoCopyToast, setShowAutoCopyToast] = useState(false);
  const [showQrCode, setShowQrCode] = useState(false);
  const [dailyQuote, setDailyQuote] = useState("");
  const [photos, setPhotos] = useState<SecretImage[]>([]);
  const [videos, setVideos] = useState<SecretVideo[]>([]);
  const [uploadLimits, setUploadLimits] = useState<UploadLimits | null>(null);
  const [storage, setStorage] = useState<MediaStorage | null>(null);
  const [isPreparingPhoto, setIsPreparingPhoto] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [quoteSource, setQuoteSource] = useState<QuoteSource>(() => readSettings().quoteSource);
  const [settingsReady, setSettingsReady] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [quickCode, setQuickCode] = useState("");
  const [quickAccessError, setQuickAccessError] = useState("");
  const secretRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const loadedQuoteSourceRef = useRef<QuoteSource | null>(null);
  const mediaBusyRef = useRef(false);

  const expiresIn = useMemo(() => {
    if (expiry === "never") return null;
    if (expiry === "custom") {
      const minutes = Number(customMinutes);
      return Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes * 60) : 0;
    }
    return Number(expiry);
  }, [customMinutes, expiry]);
  const completion = {
    content: secret.trim().length > 0 || photos.length > 0 || videos.length > 0,
    password: password.trim().length > 0,
  };
  const contentBytes = estimateSecretRequestBytes(packSecretContent({ images: photos, text: secret, videos }), password.trim().length > 0);
  const contentTooLarge = Boolean(uploadLimits && contentBytes > uploadLimits.maxSecretRequestBytes);

  async function refreshStorage() {
    const response = await fetch("/api/media/uploads", { cache: "no-store" });
    const data = await response.json() as (UploadLimits & { ok: true; storage: MediaStorage }) | { ok: false; error: string };
    if (!response.ok || !data.ok) throw new Error(data.ok === false ? data.error : "无法检查存储空间。");
    setUploadLimits(data);
    setStorage(data.storage);
    return data;
  }

  useEffect(() => {
    void refreshStorage().catch((error: Error) => setStatus(error.message));
  }, []);

  useEffect(() => {
    const focusSecret = () => secretRef.current?.focus({ preventScroll: true });
    const frame = window.requestAnimationFrame(focusSecret);
    const timer = window.setTimeout(focusSecret, 180);

    focusSecret();

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!settingsReady) return;
    if (loadedQuoteSourceRef.current === quoteSource) return;
    loadedQuoteSourceRef.current = quoteSource;

    const controller = new AbortController();

    if (quoteSource === "default") {
      const fallback = getFallbackQuote();

      setDailyQuote(fallback);
      return () => controller.abort();
    }

    const fallback = getFallbackQuote(false);

    fetch(`/api/quote?source=${quoteSource}&t=${Date.now()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { ok?: boolean; quote?: string | null } | null) => {
        const quote = data?.quote?.trim();

        if (quote) {
          setDailyQuote(quote);
          rememberQuote(quote);
        } else {
          setDailyQuote(fallback);
          rememberQuote(fallback);
        }
      })
      .catch(() => {
        setDailyQuote(fallback);
        rememberQuote(fallback);
      });

    return () => controller.abort();
  }, [quoteSource, settingsReady]);

  useEffect(() => {
    const syncSettings = () => {
      const nextSource = readSettings().quoteSource;

      setQuoteSource(nextSource);
      setSettingsReady(true);
    };

    syncSettings();
    window.addEventListener(settingsChangeEvent, syncSettings);

    return () => window.removeEventListener(settingsChangeEvent, syncSettings);
  }, []);

  function insertNewLine() {
    const textarea = secretRef.current;

    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const nextSecret = `${secret.slice(0, start)}\n${secret.slice(end)}`;

    setSecret(nextSecret);
    window.requestAnimationFrame(() => {
      textarea.focus({ preventScroll: true });
      textarea.selectionStart = start + 1;
      textarea.selectionEnd = start + 1;
    });
  }

  function visitQuickCode() {
    const code = quickCode.trim().replace(/^\/+|\/+$/g, "");

    if (!code || !/^[a-zA-Z0-9_-]+$/.test(code)) {
      setQuickAccessError("请输入有效的访问后缀");
      return;
    }

    setQuickAccessError("");
    window.location.assign(`${window.location.origin}/${encodeURIComponent(code)}`);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mediaBusyRef.current || isLoading) return;
    setStatus("");
    setCopied(false);

    if (!secret.trim() && photos.length === 0 && videos.length === 0) {
      setStatus("先写一点要焚毁的内容，或上传照片或视频。");
      return;
    }

    if (expiresIn === 0) {
      setStatus("自定义销毁时间至少 1 分钟。");
      return;
    }

    setIsLoading(true);

    try {
      const limits = await refreshStorage();
      const content = packSecretContent({
        images: photos,
        text: secret,
        videos,
      });
      if (estimateSecretRequestBytes(content, password.trim().length > 0) > limits.maxSecretRequestBytes) {
        throw new Error(`内容超过当前存储容量（${formatFileSize(limits.maxSecretRequestBytes)}），请减少照片或文字后重试。`);
      }
      const body =
        password.trim().length > 0
          ? {
              mode: "password",
              expiresIn,
              ...(await encryptWithPassword(content, password)),
            }
          : {
              mode: "plain",
              expiresIn,
              secret: content,
            };

      const requestBody = JSON.stringify(body);
      if (new TextEncoder().encode(requestBody).byteLength > limits.maxSecretRequestBytes) {
        throw new Error("内容超过当前存储容量，请减少照片或文字后重试。");
      }
      const response = await fetch("/api/secrets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: requestBody,
      });
      if (response.status === 413) throw new Error("内容超过当前存储容量，请减少照片或文字后重试。");
      const data = (await response.json()) as CreateResponse;

      if (!response.ok || !data.ok) {
        setStatus(data.ok === false ? data.error : "创建失败，请稍后重试。");
        return;
      }

      setResultUrl(data.url);
      setStatus("");
      try {
        await navigator.clipboard.writeText(data.url);
        setCopied(true);
        setShowAutoCopyToast(true);
        window.setTimeout(() => setShowAutoCopyToast(false), 2200);
      } catch {
        setCopied(false);
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "创建失败，请稍后重试。");
    } finally {
      setIsLoading(false);
    }
  }

  async function uploadVideo(file: File, limits: UploadLimits & { storage: MediaStorage }) {
    if (!file.type.startsWith("video/")) {
      throw new Error("请选择视频文件。");
    }

    if (file.size > limits.maxVideoBytes) {
      throw new Error("视频最大不能超过 30 GB。");
    }
    if (file.size + 4096 > limits.storage.availableBytes) {
      throw new Error(`存储空间不足，当前可用 ${formatFileSize(limits.storage.availableBytes)}，此视频需要 ${formatFileSize(file.size)}。`);
    }

    if (expiresIn === 0) {
      throw new Error("自定义销毁时间至少 1 分钟。");
    }

    const initResponse = await fetch("/api/media/uploads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expiresIn,
        name: file.name,
        size: file.size,
        type: file.type,
      }),
    });
    const initData = (await initResponse.json()) as MediaUploadInitResponse;

    if (!initResponse.ok || !initData.ok) {
      throw new Error(initData.ok === false ? initData.error : "视频上传失败。");
    }

    try {
      let offset = 0;

      setUploadProgress({ fileName: file.name, loaded: 0, total: file.size });

      while (offset < file.size) {
        const chunk = file.slice(offset, Math.min(offset + initData.chunkSize, file.size));

        await uploadChunk(
          `/api/media/uploads/${initData.uploadId}/chunk`,
          chunk,
          initData.uploadToken,
          offset,
          (loaded) => setUploadProgress({ fileName: file.name, loaded, total: file.size }),
        );
        offset += chunk.size;
        setUploadProgress({ fileName: file.name, loaded: offset, total: file.size });
      }

      const completeResponse = await fetch(`/api/media/uploads/${initData.uploadId}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: initData.uploadToken }),
      });
      const completeData = (await completeResponse.json()) as { ok: true } | { ok: false; error: string };

      if (!completeResponse.ok || !completeData.ok) {
        throw new Error(completeData.ok === false ? completeData.error : "视频上传失败。");
      }

      return initData.media;
    } catch (error) {
      await releaseVideo(initData.media).catch(() => {});
      throw error;
    }
  }

  async function releaseVideo(video: SecretVideo) {
    const response = await fetch(`/api/media/uploads/${video.id}`, {
      method: "DELETE", headers: { "x-upload-token": video.token },
    });
    if (!response.ok) throw new Error("无法释放视频存储，请稍后重试。");
  }

  async function removeVideo(index: number) {
    if (mediaBusyRef.current || isLoading) return;
    mediaBusyRef.current = true;
    setIsPreparingPhoto(true);
    try {
      await releaseVideo(videos[index]);
      setVideos((value) => value.filter((_, itemIndex) => itemIndex !== index));
      await refreshStorage();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "移除失败。");
    } finally {
      mediaBusyRef.current = false;
      setIsPreparingPhoto(false);
    }
  }

  async function clearContent() {
    if (mediaBusyRef.current || isLoading) return;
    mediaBusyRef.current = true;
    setIsPreparingPhoto(true);
    try {
      const results = await Promise.allSettled(videos.map(releaseVideo));
      const remaining = videos.filter((_, index) => results[index].status === "rejected");
      setVideos(remaining);
      setPhotos([]);
      setSecret("");
      setPassword("");
      setResultUrl("");
      setCopied(false);
      setShowAutoCopyToast(false);
      setStatus(remaining.length ? "部分视频未能释放空间，请重试移除。" : "");
      await refreshStorage();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "清空失败。");
    } finally {
      mediaBusyRef.current = false;
      setIsPreparingPhoto(false);
    }
  }

  async function handleMediaFiles(files: File[]) {
    if (files.length === 0 || mediaBusyRef.current || isLoading) return;
    mediaBusyRef.current = true;

    setStatus("");
    setIsPreparingPhoto(true);

    try {
      const nextPhotos = [...photos];
      const nextVideos = [...videos];
      const limits = await refreshStorage();
      const failures: string[] = [];

      for (const file of files) {
        try {
          if (file.type.startsWith("image/")) {
            const nextPhoto = await prepareImage(file);

            const nextContent = packSecretContent({ images: [...nextPhotos, nextPhoto], text: secret, videos: nextVideos });
            if (estimateSecretRequestBytes(nextContent, password.trim().length > 0) > limits.maxSecretRequestBytes) {
              throw new Error(`内容超过当前存储容量（${formatFileSize(limits.maxSecretRequestBytes)}），请减少照片或文字。`);
            }

            nextPhotos.push(nextPhoto);
            setPhotos([...nextPhotos]);
          } else if (file.type.startsWith("video/")) {
            const nextContent = packSecretContent({ images: nextPhotos, text: secret, videos: [...nextVideos, { kind: "video", id: "0".repeat(32), token: "0".repeat(43), name: file.name, type: file.type, size: file.size }] });
            if (estimateSecretRequestBytes(nextContent, password.trim().length > 0) > limits.maxSecretRequestBytes) throw new Error("内容超过当前存储容量，请减少照片或文字。");
            const nextVideo = await uploadVideo(file, await refreshStorage());

            nextVideos.push(nextVideo);
            setVideos([...nextVideos]);
          } else {
            throw new Error("请选择照片或视频文件。");
          }
        } catch (error) {
          failures.push(`${file.name}：${error instanceof Error ? error.message : "媒体处理失败。"}`);
        }
      }

      setPhotos(nextPhotos);
      setVideos(nextVideos);
      if (failures.length) setStatus(`${failures.length} 个文件未能上传；已成功的文件已保留。${failures.slice(0, 3).join(" ")}`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "媒体处理失败，请换一个文件试试。");
    } finally {
      mediaBusyRef.current = false;
      setIsPreparingPhoto(false);
      setUploadProgress(null);
      if (photoInputRef.current) {
        photoInputRef.current.value = "";
      }
      void refreshStorage().catch(() => {});
    }
  }

  async function handlePhotoChange(fileList: FileList | null | undefined) {
    await handleMediaFiles(Array.from(fileList ?? []));
  }

  function handleSecretPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = getMediaFilesFromClipboard(event.clipboardData);

    if (files.length === 0) return;

    event.preventDefault();
    void handleMediaFiles(files);
  }

  async function pasteClipboardMedia() {
    if (!navigator.clipboard?.read) {
      setStatus("当前浏览器不支持读取剪贴板文件。");
      return;
    }

    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];

      for (const item of items) {
        const type = item.types.find((value) => value.startsWith("image/") || value.startsWith("video/"));

        if (type) {
          const blob = await item.getType(type);
          const extension = type.split("/")[1]?.split(";")[0] || "media";

          files.push(new File([blob], `clipboard-${Date.now()}.${extension}`, { type }));
        }
      }

      if (files.length === 0) {
        setStatus("剪贴板没有照片或视频。");
        return;
      }

      await handleMediaFiles(files);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "读取剪贴板失败。");
    }
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "v") {
        event.preventDefault();
        void pasteClipboardMedia();
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  async function copyResult() {
    if (!resultUrl) return;

    try {
      await navigator.clipboard.writeText(resultUrl);
      setCopied(true);
      setStatus("");
    } catch {
      setCopied(false);
      setStatus("复制失败，请长按或选中链接手动复制。");
    }
  }

  function resetCreateForm() {
    setSecret("");
    setPassword("");
    setPhotos([]);
    setVideos([]);
    setResultUrl("");
    setStatus("");
    setCopied(false);
    setUploadProgress(null);
    setShowAutoCopyToast(false);
    setShowQrCode(false);
    window.requestAnimationFrame(() => secretRef.current?.focus({ preventScroll: true }));
  }

  return (
    <Shell>
      {showAutoCopyToast ? <div className="toast-notice">链接已经自动复制</div> : null}
      {showQrCode && resultUrl ? <LinkQrCode onClose={() => setShowQrCode(false)} url={resultUrl} /> : null}
      {!resultUrl ? <section className="hero">
        <div className="hero-icon">
          <LogoMark large />
          <span className="verified-badge">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
          </span>
        </div>
        <h1>{siteName}</h1>
      </section> : null}

      <form
        className={resultUrl ? "oauth-panel create-panel create-panel--result" : "oauth-panel create-panel"}
        onSubmit={handleCreate}
      >
        {resultUrl ? (
          <div className="created-state">
            <div aria-hidden="true" className="created-check">
              <svg fill="none" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" /></svg>
            </div>
            <div className="created-heading">
              <h2>链接准备好了</h2>
              <p>{photos.length + videos.length > 0 ? `${photos.length + videos.length} 个文件 · ${formatFileSize(photos.reduce((total, photo) => total + photo.size, 0) + videos.reduce((total, video) => total + video.size, 0))}，` : ""}现在就分享给对方吧。</p>
            </div>
            <div className="result-box result-box--share">
              <input aria-label="生成的分享链接" className="result-link" onFocus={(event) => event.currentTarget.select()} readOnly title={resultUrl} type="text" value={resultUrl} />
              <div className="result-actions">
                <button aria-label="显示链接二维码" className="share-button qr-button" onClick={() => setShowQrCode(true)} title="显示二维码" type="button">
                  <QrCodeIcon />
                </button>
                <button className="share-button share-copy" onClick={copyResult} type="button">
                  <svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><rect height="14" rx="2" stroke="currentColor" strokeWidth="1.8" width="11" x="9" y="7" /><path d="M6 17H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
                  <span aria-live="polite">{copied ? "已复制" : "复制"}</span>
                </button>
              </div>
            </div>
            {status ? <p className="status-text" role="status">{status}</p> : null}
            <button className="btn-pill btn-pill-primary" onClick={resetCreateForm} type="button">
              创建新{siteName}
            </button>
          </div>
        ) : (
          <>
            <div className="field">
              <div className="field-head field-head--secret">
                <span className="secret-field-title">秘密内容</span>
                <div className="quick-access">
                  <input
                    aria-label="快速访问域名后缀"
                    autoCapitalize="none"
                    autoComplete="off"
                    className="quick-access-input"
                    onChange={(event) => {
                      setQuickCode(event.target.value);
                      if (quickAccessError) setQuickAccessError("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        visitQuickCode();
                      }
                    }}
                    placeholder="输入域名后缀，快速访问"
                    spellCheck={false}
                    value={quickCode}
                  />
                  <button className="quick-access-button" onClick={visitQuickCode} type="button">
                    访问
                  </button>
                </div>
                <button className="newline-button" onClick={insertNewLine} type="button">
                  换行
                </button>
              </div>
              {quickAccessError ? <p className="quick-access-error">{quickAccessError}</p> : null}
              <textarea
                autoComplete="off"
                autoFocus
                onChange={(event) => setSecret(event.target.value)}
                onPaste={handleSecretPaste}
                placeholder={dailyQuote || "正在生成一言..."}
                ref={secretRef}
                value={secret}
              />
            </div>

        <div className="photo-field">
          <MediaList
            disabled={isPreparingPhoto || isLoading}
            images={photos}
            onRemoveImage={(index) => setPhotos((value) => value.filter((_, itemIndex) => itemIndex !== index))}
            onRemoveVideo={(index) => void removeVideo(index)}
            videos={videos}
          />
          <p className={contentTooLarge ? "storage-hint storage-hint--warning" : "storage-hint"} role="status">
            数量不限。{uploadLimits ? `内容占用 ${formatFileSize(contentBytes)} / ${formatFileSize(uploadLimits.maxSecretRequestBytes)}` : "正在检查存储容量…"}
            {storage ? `；视频可用空间 ${formatFileSize(storage.availableBytes)}` : ""}
            {contentTooLarge ? "。已超出容量，请减少照片或文字。" : "。"}
          </p>

          {uploadProgress ? (
            <div className="upload-progress" aria-label="上传进度">
              <div>
                <strong>{uploadProgress.fileName}</strong>
                <span>{Math.round((uploadProgress.loaded / uploadProgress.total) * 100)}%</span>
              </div>
              <progress max={uploadProgress.total} value={uploadProgress.loaded} />
            </div>
          ) : null}

          <label
            className={isPreparingPhoto ? "photo-upload-button photo-upload-button--disabled" : "photo-upload-button"}
          >
            {isPreparingPhoto ? "处理中..." : photos.length > 0 || videos.length > 0 ? "继续上传" : "上传照片/视频"}
            <input
              accept="image/*,video/*"
              className="photo-input"
              disabled={isPreparingPhoto || isLoading}
              multiple
              onChange={(event) => void handlePhotoChange(event.target.files)}
              ref={photoInputRef}
              type="file"
            />
          </label>
        </div>

        <div className="section-title">销毁时间</div>
        <div className="expiry-grid">
          {expiryOptions.map((option) => (
            <button
              className={expiry === option.value ? "choice-card choice-card--active" : "choice-card"}
              key={option.value}
              onClick={() => setExpiry(option.value)}
              type="button"
            >
              <strong>{option.label}</strong>
              <span>{option.hint}</span>
            </button>
          ))}
        </div>

        {expiry === "custom" ? (
          <label className="field field--inline">
            <span>自定义分钟数</span>
            <input
              inputMode="numeric"
              min="1"
              onChange={(event) => setCustomMinutes(event.target.value)}
              type="number"
              value={customMinutes}
            />
          </label>
        ) : null}

        <label className="field">
          <span>访问密码</span>
          <span className="password-field">
            <input
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              className={showPassword ? "" : "masked-input"}
              name="burn-key"
              onChange={(event) => setPassword(event.target.value)}
              placeholder="可留空；重要内容建议设置"
              spellCheck={false}
              type="text"
              value={password}
            />
            <button
              aria-label={showPassword ? "隐藏密码" : "显示密码"}
              className="password-eye"
              onClick={() => setShowPassword((value) => !value)}
              title={showPassword ? "隐藏密码" : "显示密码"}
              type="button"
            >
              {showPassword ? (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 3l18 18" />
                  <path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" />
                  <path d="M9.9 5.1A9.8 9.8 0 0 1 12 5c5 0 8.7 4.4 10 7a15.8 15.8 0 0 1-2.2 3.2" />
                  <path d="M6.6 6.6C4.4 8 2.8 10.1 2 12c1.3 2.6 5 7 10 7a9.7 9.7 0 0 0 4.3-1" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M2 12s3.7-7 10-7 10 7 10 7-3.7 7-10 7S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </span>
        </label>

        <div className="completion-meter" aria-label="填写进度">
          <span className={completion.content ? "active" : ""}>
            <i />
          </span>
          <span className={completion.password ? "active" : ""}>
            <i />
          </span>
        </div>

        {status ? <p className="status-text">{status}</p> : null}

        <div className="action-stack">
          <button className="btn-pill btn-pill-primary" disabled={isLoading || isPreparingPhoto || contentTooLarge} type="submit">
            {isLoading ? "生成中..." : `生成${siteName}链接`}
          </button>
          <button
            className="btn-pill btn-pill-secondary"
            disabled={isLoading || isPreparingPhoto}
            onClick={() => void clearContent()}
            type="button"
          >
            清空
          </button>
        </div>
          </>
        )}
      </form>
    </Shell>
  );
}
