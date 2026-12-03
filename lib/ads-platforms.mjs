export const adProviders = {
  meta: {
    name: "Meta Ads",
    portal: "https://developers.facebook.com/apps/",
    setup:
      "Crie um aplicativo com a Marketing API e configure o login do Facebook. Para leitura, habilite ads_read. Para controlar campanhas, habilite também ads_management.",
    keys: ["META_ADS_APP_ID", "META_ADS_APP_SECRET"],
    placement:
      "No anúncio, cole os parâmetros no campo Parâmetros de URL. Mantenha sua página no campo URL do site.",
    params:
      "utm_source=fb&utm_medium={{adset.id}}&utm_campaign={{campaign.id}}&utm_content={{ad.id}}&utm_term={{placement}}",
  },
  google: {
    name: "Google Ads",
    portal: "https://console.cloud.google.com/apis/credentials",
    setup:
      "Ative a Google Ads API e crie um cliente OAuth do tipo aplicativo da Web. O developer token vem do Centro de API da conta de administrador do Google Ads e precisa permitir contas reais.",
    keys: [
      "GOOGLE_ADS_CLIENT_ID",
      "GOOGLE_ADS_CLIENT_SECRET",
      "GOOGLE_ADS_DEVELOPER_TOKEN",
    ],
    placement:
      "Em Opções de URL da campanha, cole os parâmetros em Sufixo do URL final. A URL final é a página de destino.",
    params:
      "utm_source=google&utm_medium={adgroupid}&utm_campaign={campaignid}&utm_content={creative}&utm_term={keyword}",
  },
  tiktok: {
    name: "TikTok Ads",
    portal: "https://business-api.tiktok.com/portal/apps",
    setup:
      "Cadastre seu app no TikTok for Business e solicite acesso a contas, campanhas e relatórios. Para pausar ou reativar, o app também precisa da permissão de gestão de campanhas.",
    keys: ["TIKTOK_ADS_APP_ID", "TIKTOK_ADS_APP_SECRET"],
    placement:
      "No anúncio, use o link completo como URL de destino. Em campanhas Smart+, o identificador do anúncio pode ser diferente do identificador do criativo.",
    params:
      "utm_source=tiktok&utm_medium=__AID__&utm_campaign=__CAMPAIGN_ID__&utm_content=__CID__&utm_term=__PLACEMENT__",
  },
  chatgpt: {
    name: "ChatGPT Ads",
    portal: "https://ads.openai.com/",
    setup:
      "Em Settings do Ads Manager da OpenAI, gere uma chave da Advertiser API para a conta de anúncios. Configure-a no servidor e clique em conectar para verificar a conta.",
    keys: ["OPENAI_ADS_API_KEY"],
    placement:
      "Nas configurações de rastreamento da página de destino, use os parâmetros no modelo de query string da campanha ou anúncio.",
    params:
      "utm_source=chatgpt&utm_medium=paid&utm_campaign={campaign_id}&utm_content={ad_id}",
  },
  pinterest: {
    name: "Pinterest Ads",
    portal: "https://developers.pinterest.com/apps/",
    setup:
      "Crie seu app no Pinterest Developers e habilite acesso à API de anúncios. Autorize ads:read para consulta e ads:write se quiser controlar campanhas.",
    keys: ["PINTEREST_ADS_APP_ID", "PINTEREST_ADS_APP_SECRET"],
    placement:
      "Em um anúncio padrão, cole o link completo no campo URL de destino do Pin promovido.",
    params:
      "utm_source=pinterest&utm_medium={adgroupid}&utm_campaign={campaignid}&utm_content={creative_id}",
  },
};

export function trackingLink(provider, destination) {
  const url = new URL(destination);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error("Informe o endereço público da página.");
  const params = adProviders[provider].params;
  for (const [key] of new URLSearchParams(params)) url.searchParams.delete(key);
  const hash = url.hash;
  url.hash = "";
  return url.href + (url.search ? "&" : "?") + params + hash;
}
