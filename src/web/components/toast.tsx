import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./toast.css";

const ToastContext = createContext<{ show(message: string): void; setHost(host: HTMLElement | null): void }>({ show: () => {}, setHost: () => {} });
export const useToast = () => useContext(ToastContext).show;
export const useToastHost = () => useContext(ToastContext).setHost;
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  const [host, setHost] = useState<HTMLElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(""), 3200);
  }, []);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const status = <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{message}</div>;
  return <ToastContext.Provider value={{ show, setHost }}>{children}{host ? createPortal(status, host) : status}{createPortal(<div className="settings-toast" aria-hidden="true">{message}</div>, document.body)}</ToastContext.Provider>;
}
