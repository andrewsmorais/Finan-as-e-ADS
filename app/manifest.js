export default function manifest() {
  return {
    id: "/", name: "Finanças & ADS", short_name: "Finanças", lang: "pt-BR",
    start_url: "/", scope: "/", display: "standalone", background_color: "#f6f5f3", theme_color: "#262520",
    icons: [192, 512].map(size => ({
      src: "/icon-" + size + ".png", sizes: size + "x" + size, type: "image/png", purpose: "any maskable"
    }))
  };
}
