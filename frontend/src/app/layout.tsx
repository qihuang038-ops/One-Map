import type { Metadata } from "next";
import "mapbox-gl/dist/mapbox-gl.css";
import "tdesign-react/es/style/index.css";
import "./globals.css";

export const metadata: Metadata = {
  title: "省域自然资源一张图人工智能平台原型",
  description: "多智能体协同编排原型",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
