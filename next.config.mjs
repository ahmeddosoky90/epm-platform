/** @type {import('next').NextConfig} */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];
const nextConfig = {
  reactStrictMode: true,
  // Next.js truncates request bodies at 10 MB when middleware runs; uploads may be up to UPLOAD_MAX_MB (25) plus form overhead.
  experimental: { middlewareClientMaxBodySize: `${Number(process.env.UPLOAD_MAX_MB ?? 25) + 5}mb` },
  serverExternalPackages: ["ssh2", "imapflow", "nodemailer", "exceljs", "@node-rs/bcrypt"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};
export default nextConfig;
