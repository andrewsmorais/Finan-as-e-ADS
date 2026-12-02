"use client";
import { createContext, useContext, useEffect, useState } from "react";

const InstallContext=createContext(null);
export function InstallProvider({children}) {
  const [prompt,setPrompt] = useState(null);
  const [ios,setIos] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    if (window.matchMedia("(display-mode: standalone)").matches || navigator.standalone) return;
    setIos(/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
    const capture = event => { event.preventDefault(); setPrompt(event); };
    const done = () => {setPrompt(null);setIos(false);};
    window.addEventListener("beforeinstallprompt",capture);
    window.addEventListener("appinstalled",done);
    return () => {window.removeEventListener("beforeinstallprompt",capture);window.removeEventListener("appinstalled",done);};
  },[]);
  return <InstallContext.Provider value={{prompt,ios,setPrompt}}>{children}</InstallContext.Provider>;
}
export function InstallApp(){
  const {prompt,ios,setPrompt}=useContext(InstallContext);
  const [help,setHelp]=useState(false);
  if (!prompt && !ios) return null;
  return <div><button type="button" className="secondary" onClick={async () => {
    if (!prompt) return setHelp(!help);
    await prompt.prompt(); await prompt.userChoice; setPrompt(null);
  }}>Instalar no celular</button>{help && <p>No Safari, toque em Compartilhar e depois em Adicionar à Tela de Início.</p>}</div>;
}
