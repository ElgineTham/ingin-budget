import "./style.css";
import { mountApp } from "./ui/app";
import { createApi } from "./ui/api";

const useApi = import.meta.env.PROD || import.meta.env.VITE_USE_API === "1";

mountApp(document.getElementById("app")!, {
  store: window.localStorage,
  now: () => new Date(),
  api: useApi
    ? createApi({ fetch: window.fetch.bind(window), passcodeStore: window.localStorage })
    : undefined,
});
