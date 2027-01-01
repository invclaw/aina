import { experimental_createPluginI18n } from "@get-bb/plugin-sdk/app";
import { localeCatalogs } from "./action-i18n-locales.js";
export const actionI18n = experimental_createPluginI18n({
  en: {
    checking: "Checking the address…",
    different: "Reaches a different aina server",
    waiting: "Set up, but not answering yet",
    public: "Public on the internet (Funnel is on)",
    private: "Reachable on your tailnet",
    install: "Install Tailscale",
    installBody:
      "Install Tailscale on the machine running this aina server, then sign in.",
    connect: "Connect Tailscale",
    login: "Sign in to Tailscale",
    loginBody: "Sign in to Tailscale on the machine running this aina server.",
    approve: "Approve this machine",
    approveBody: "This machine is waiting for approval in your tailnet.",
    dns: "Turn on MagicDNS",
    dnsBody: "Tailscale needs MagicDNS to give this machine a ts.net name.",
    https: "Turn on HTTPS certificates",
    httpsBody:
      "Tailscale needs HTTPS certificates to serve aina at an https:// address. They're in the same DNS settings.",
    setup: "Not set up",
    address: "Gives aina a private HTTPS address on your tailnet.",
    namedAddress:
      "Gives aina a private HTTPS address at {name}. Only devices on your tailnet can open it.",
    ports: "Serve ports are in use",
    read: "Couldn't read Tailscale",
    payload: "Unexpected status payload.",
  },
  ...localeCatalogs,
});
