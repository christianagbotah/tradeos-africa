/**
 * useDesktopRuntime — owns the DesktopRuntime lifecycle for the App.
 *
 * Responsibilities:
 *   - Lazily create a DesktopRuntime on first mount (unless demo mode is on).
 *   - Bootstrap the runtime (call runtime.bootstrap()).
 *   - Track the bootstrap state (SIGNED_OUT / NEEDS_BUSINESS / READY / SESSION_EXPIRED).
 *   - Expose login/logout helpers that re-bootstrap after a state change.
 *   - Expose the runtime + ready state to screens.
 *
 * In demo mode (VITE_TRADEOS_DEMO=true) the runtime is NOT created; the hook
 * returns `runtime: null` so screens fall through to sample data.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { DesktopRuntime, type DesktopBootstrapState, type DesktopReadyState } from "../lib/desktop-runtime.js";
import { createDesktopRuntime } from "../lib/desktop-runtime-factory.js";
import { isDemoMode } from "../lib/sample-data.js";

export interface DesktopRuntimeHook {
  demoMode: boolean;
  runtime: DesktopRuntime | null;
  state: DesktopBootstrapState | null;
  ready: DesktopReadyState | null;
  loading: boolean;
  error: string | null;
  login: (identifier: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  switchWorkspace:(businessId:string,branchId:string)=>Promise<void>;
}

export function useDesktopRuntime(): DesktopRuntimeHook {
  const demoMode = isDemoMode();
  const runtimeRef = useRef<DesktopRuntime | null>(null);
  const [state, setState] = useState<DesktopBootstrapState | null>(null);
  const [loading, setLoading] = useState<boolean>(!demoMode);
  const [error, setError] = useState<string | null>(null);
  const [runtimeReady, setRuntimeReady] = useState<boolean>(false);

  // Async runtime creation: resolveSessionStore() may need to load the Tauri
  // native store plugin, so the factory is async. In demo mode we skip creation.
  useEffect(() => {
    if (demoMode) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { runtime } = await createDesktopRuntime();
        if (cancelled) return;
        runtimeRef.current = runtime;
        setRuntimeReady(true);
        // Bootstrap immediately after creation.
        setLoading(true);
        setError(null);
        try {
          const next = await runtime.bootstrap();
          if (!cancelled) setState(next);
        } catch (e) {
          if (!cancelled) {
            setError(e instanceof Error ? e.message : String(e));
            setState(null);
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      } catch (e) {
        // createDesktopRuntime can throw if secure storage is unavailable
        // (e.g. Tauri runtime detected but the store plugin is missing).
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
          setLoading(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [demoMode]);

  const bootstrap = useCallback(async () => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    setLoading(true);
    setError(null);
    try {
      const next = await runtime.bootstrap();
      setState(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState(runtime.getCurrentReadyState());
    } finally {
      setLoading(false);
    }
  }, []);

  const login = useCallback(async (identifier: string, password: string) => {
    const runtime = runtimeRef.current;
    if (!runtime) throw new Error("Desktop runtime is not initialised. Secure session storage may be unavailable.");
    setLoading(true);
    setError(null);
    try {
      const next = await runtime.login(identifier, password);
      setState(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState(runtime.getCurrentReadyState());
      throw e;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    setLoading(true);
    setError(null);
    try {
      await runtime.logout();
      setState({status:"SIGNED_OUT",queue:await runtime.getQueueState()});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState(runtime.getCurrentReadyState());
    } finally {
      setLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    await bootstrap();
  }, [bootstrap]);

  const switchWorkspace=useCallback(async(businessId:string,branchId:string)=>{
    const runtime=runtimeRef.current;
    if(!runtime)throw Error("Desktop runtime unavailable.");
    setLoading(true);setError(null);
    try{setState(await runtime.switchWorkspace(businessId,branchId));}
    catch(e){setState(runtime.getCurrentReadyState());throw e;}
    finally{setLoading(false);}
  },[]);
  const ready = runtimeReady && state?.status === "READY" ? state : null;
  const scope=ready?JSON.stringify([ready.user.id,ready.business.id,ready.branch.id,ready.membership.role,ready.membership.staffId]):null;
  useEffect(()=>{
    const runtime=runtimeRef.current;if(!runtime||!scope)return;
    let active=true;
    const read=async()=>{
      try{
        const current=runtime.getCurrentReadyState();
        if(!current||JSON.stringify([current.user.id,current.business.id,current.branch.id,current.membership.role,current.membership.staffId])!==scope)return;
        const queue=await runtime.getQueueState();
        if(!active)return;
        setState(old=>old?.status==="READY"&&JSON.stringify([old.user.id,old.business.id,old.branch.id,old.membership.role,old.membership.staffId])===scope?(old.queue.pending===queue.pending&&old.queue.blocked===queue.blocked&&old.queue.failed===queue.failed?old:{...old,queue}):old);
      }catch{if(active)setError("Local queue counts could not be verified. Open Sync & review.");}
    };
    void read();const timer=window.setInterval(()=>void read(),3000);
    return()=>{active=false;window.clearInterval(timer);};
  },[scope]);

  return {
    demoMode,
    runtime: runtimeRef.current,
    state,
    ready,
    loading,
    error,
    login,
    logout,
    refresh,
    switchWorkspace,
  };
}
