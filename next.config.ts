import type { NextConfig } from "next";

const config: NextConfig = {
  // Lets you open the dev server from an iPad/phone on the same Wi-Fi.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "*.local"],
};

export default config;
