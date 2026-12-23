"use client";
import { useEffect } from "react";
import { flushOfflineQueue } from "@/lib/offline-queue";

export function PwaRegister() {
    useEffect(() => {
        if ("serviceWorker" in navigator) {
            window.addEventListener("load", () => {
                navigator.serviceWorker.register("/sw.js").catch((err) => {
                    console.error("Service Worker registration failed: ", err);
                });
            });
        }
        // Offline report queue: retry queued submissions on load and whenever
        // connectivity returns, from any page (see lib/offline-queue).
        const flush = () => { flushOfflineQueue().catch(() => { /* stays queued */ }); };
        flush();
        window.addEventListener("online", flush);
        return () => window.removeEventListener("online", flush);
    }, []);

    return null;
}
