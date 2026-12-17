import { Capacitor, registerPlugin } from "@capacitor/core";
export const AMKeyStore = registerPlugin("AMKeyStore");
export const isNativePlatform = () => Capacitor.isNativePlatform();
