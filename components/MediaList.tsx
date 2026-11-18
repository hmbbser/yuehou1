"use client";

import { useEffect, useState } from "react";
import { ImageLightbox } from "./ImageLightbox";
import { SecretImage, SecretVideo } from "@/lib/secret-content";
import { formatFileSize } from "@/lib/upload-limits";

type Props = {
  images: SecretImage[];
  videos: SecretVideo[];
  disabled?: boolean;
  onRemoveImage?: (index: number) => void;
  onRemoveVideo?: (index: number) => void;
};

const pageSize = 4;

export function MediaList({ images, videos, disabled, onRemoveImage, onRemoveVideo }: Props) {
  const [pageIndex, setPageIndex] = useState(0);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const count = images.length + videos.length;
  const pageCount = Math.max(1, Math.ceil(count / pageSize));
  const page = Math.min(pageIndex, pageCount - 1);
  const items = [...images, ...videos];
  const selectedIndex = previewIndex === null ? null : Math.min(previewIndex, count - 1);
  const preview = selectedIndex === null ? null : items[selectedIndex];

  useEffect(() => {
    setPageIndex((current) => Math.min(current, pageCount - 1));
  }, [pageCount]);

  if (count === 0) return null;

  return (
    <div className="media-collection">
      <p className="media-summary">{images.length} 张照片 · {videos.length} 个视频 · 点击预览</p>
      <div aria-label="照片和视频列表" className="photo-list">
        {items.slice(page * pageSize, (page + 1) * pageSize).map((item, offset) => {
          const index = page * pageSize + offset;
          const isVideo = item.kind === "video";
          const remove = isVideo ? onRemoveVideo : onRemoveImage;
          const name = item.name || (isVideo ? "视频" : "图片");
          return (
            <div className="photo-preview" key={isVideo ? item.id : `image-${index}`}>
              <button aria-label={`预览${isVideo ? "视频" : "图片"} ${name}`} className={`photo-thumb-button${isVideo ? " video-thumb" : ""}`} onClick={() => setPreviewIndex(index)} type="button">
                {isVideo ? (
                  <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 8 7 4-7 4V8Z" /></svg>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img alt={name} loading="lazy" src={item.dataUrl} />
                )}
              </button>
              <button className="media-file-name" onClick={() => setPreviewIndex(index)} type="button">
                <strong>{name}</strong><span>{formatFileSize(item.size)}</span>
              </button>
              {remove ? <button aria-label={`移除${isVideo ? "视频" : "图片"} ${name}`} className="icon-button" disabled={disabled} onClick={() => remove(isVideo ? index - images.length : index)} type="button">移除</button> : null}
            </div>
          );
        })}
      </div>
      {pageCount > 1 ? (
        <nav aria-label="媒体列表翻页" className="media-pagination">
          <button className="icon-button" disabled={page === 0} onClick={() => setPageIndex(page - 1)} type="button">上一页</button>
          <span aria-live="polite" aria-atomic="true">第 {page + 1} / {pageCount} 页</span>
          <button className="icon-button" disabled={page === pageCount - 1} onClick={() => setPageIndex(page + 1)} type="button">下一页</button>
        </nav>
      ) : null}
      {preview && selectedIndex !== null ? (
        <ImageLightbox
          alt={preview.name || "媒体预览"}
          count={count}
          onClose={() => setPreviewIndex(null)}
          onNext={() => setPreviewIndex(Math.min(selectedIndex + 1, count - 1))}
          onPrevious={() => setPreviewIndex(Math.max(selectedIndex - 1, 0))}
          position={selectedIndex + 1}
          src={preview.kind === "video" ? `/api/media/${preview.id}?token=${encodeURIComponent(preview.token)}` : preview.dataUrl}
          video={preview.kind === "video"}
        />
      ) : null}
    </div>
  );
}
