"use client";

import { useEffect, useState } from "react";
import { Button } from "../ui/button";
import {useWorkspace} from "./use-workspace";
import {browserUpdateSafety,updateSafetyMessage} from "../../../lib/update-safety";

// Built into the loaded page, not learned from the live server on first poll.
const LOADED_RELEASE_ID = process.env.NEXT_PUBLIC_TRADEOS_CLIENT_RELEASE?.trim() ?? "";
const POLL_INTERVAL_MS = 60_000;

interface BuildResponse {
  buildId?: string | null;
}

export function DeploymentUpdateGuard() {
  const {queue}=useWorkspace();
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [safety,setSafety]=useState<ReturnType<typeof browserUpdateSafety>|null>(null);
  const [checking,setChecking]=useState(false);
  const [message,setMessage]=useState("");

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !LOADED_RELEASE_ID) return;

    let cancelled = false;

    const checkForUpdate = async () => {
      if (document.visibilityState === "hidden") return;

      try {
        const response = await fetch(`/client-build?ts=${Date.now()}`, {
          cache: "no-store",
          headers: { accept: "application/json" },
        });
        if (!response.ok) return;

        const payload = (await response.json()) as BuildResponse;
        const activeBuildId = typeof payload.buildId === "string" ? payload.buildId.trim() : "";
        if (!/^[a-f0-9]{40}$/.test(activeBuildId)) return;

        if (LOADED_RELEASE_ID !== activeBuildId && !cancelled) {
          setUpdateAvailable(true);
        }
      } catch {
        // Version checks must never interrupt normal TradeOS work while offline
        // or during a transient network failure.
      }
    };

    void checkForUpdate();
    const intervalId = window.setInterval(() => void checkForUpdate(), POLL_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void checkForUpdate();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(()=>{
    if(!updateAvailable)return;
    const inspect=()=>setSafety(browserUpdateSafety(queue.online&&navigator.onLine));
    inspect();
    const timer=window.setInterval(inspect,2000);
    window.addEventListener("storage",inspect);
    return ()=>{window.clearInterval(timer);window.removeEventListener("storage",inspect);};
  },[updateAvailable,queue.online]);

  async function reloadSafely(){
    if(checking)return;
    setMessage("");
    const initial=browserUpdateSafety(queue.online&&navigator.onLine);
    setSafety(initial);
    if(!initial.safe){setMessage(updateSafetyMessage(initial));return;}
    setChecking(true);
    try{
      const response=await fetch(`/client-build?ts=${Date.now()}`,{cache:"no-store",redirect:"error",headers:{accept:"application/json"}});
      if(!response.ok)throw Error("Could not verify the active release");
      const result=await response.json() as BuildResponse;
      if(typeof result.buildId!=="string"||!/^[a-f0-9]{40}$/.test(result.buildId))throw Error("Could not verify the active release");
      if(result.buildId===LOADED_RELEASE_ID){setUpdateAvailable(false);return;}
      // Synchronous final scan immediately before the reload, after all awaits.
      const latest=browserUpdateSafety(queue.online&&navigator.onLine);
      setSafety(latest);
      if(!latest.safe){setMessage(updateSafetyMessage(latest));return;}
      window.location.reload();
    }catch{setMessage("Could not verify the update. Continue working and try again later.");}
    finally{setChecking(false);}
  }

  if (!updateAvailable) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "sticky",
        top: 0,
        zIndex: 80,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "1rem",
        flexWrap:"wrap",
        padding: "0.75rem 1rem",
        borderBottom: "1px solid var(--tos-border, #d8d5cf)",
        background: "var(--tos-surface, #fff)",
        boxShadow: "0 8px 24px rgba(15, 23, 42, 0.08)",
      }}
    >
      <div>
        <strong>TradeOS update available</strong>
        <div style={{ fontSize: "0.875rem", marginTop: "0.125rem" }}>
          {message||(safety?updateSafetyMessage(safety):"Checking local transaction safety…")}
        </div>
      </div>
      <Button variant="gold" disabled={!safety?.safe||checking} onClick={() => void reloadSafely()}>
        {checking?"Verifying…":"Reload now"}
      </Button>
    </div>
  );
}
