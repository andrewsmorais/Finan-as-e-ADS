import { InstallProvider } from "./install-app";
import "./globals.css";

export const viewport = {themeColor:"#262520",viewportFit:"cover"};
export const metadata = {
  appleWebApp:{capable:true,title:"Finanças & ADS"},
  icons:{apple:"/apple-touch-icon.png"},
  title: "Finanças & ADS",
  description: "Painel pessoal de finanças e performance de anúncios"
};

export default function RootLayout({ children }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <body><InstallProvider>{children}</InstallProvider></body>
    </html>
  );
}
