"use client";

import { QRCodeSVG } from "qrcode.react";
import { Modal } from "./Modal";

export function QrCodeIcon() {
  return (
    <svg aria-hidden="true" fill="none" viewBox="0 0 24 24">
      <path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h3v3h3v3h-6zM12 3v3M3 12h3m3 0h6m-3-3v6m6-3h3m-9 6v3m9-6v-3" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  );
}

export function LinkQrCode({ url, onClose }: { url: string; onClose: () => void }) {
  return (
    <Modal className="modal--qr" label="链接二维码" onClose={onClose}>
      <section className="qr-card">
        <button aria-label="关闭二维码" className="modal-close" onClick={onClose} type="button">×</button>
        <h2>扫码打开链接</h2>
        <p>用手机相机或扫一扫访问</p>
        <div className="qr-code">
          <QRCodeSVG bgColor="#ffffff" fgColor="#111113" level="M" marginSize={4} size={256} title="生成链接的二维码" value={url} />
        </div>
        <code>{url}</code>
        <p className="qr-card__hint">点击背景即可关闭</p>
      </section>
    </Modal>
  );
}
