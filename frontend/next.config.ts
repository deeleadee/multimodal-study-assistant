import type { NextConfig } from "next";

const config: NextConfig = { output: "standalone", turbopack: { root: __dirname }, devIndicators: false };

export default config;
