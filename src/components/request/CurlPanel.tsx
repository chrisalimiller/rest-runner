import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useExitTransition } from "../useExitTransition";
import "../panelsSidebarMotion.css";
import { CURL_SHELL_LABELS, requestToCurl, type CurlShell } from "../../lib/curl";
import { Collapse } from "../Collapse";
import { RainbowText } from "../RainbowText";
import { useCertificates } from "../CertificatesDialog";
import { currentMasker } from "../../lib/secrets";
import { load, save } from "../../lib/storage";
import type { Vars } from "../../lib/template";
import type { RequestDef } from "../../lib/types";

const SHELL_KEY = "rest-runner.curl-shell";
const COLLAPSED_KEY = "rest-runner.curl-collapsed";
const SHELLS: CurlShell[] = ["bash", "cmd"];

function defaultShell(): CurlShell {
  const platform = typeof navigator !== "undefined" ? navigator.userAgent : "";
  return /Windows/i.test(platform) ? "cmd" : "bash";
}

interface Props {
  def: RequestDef;
  vars: Vars;
  envName?: string;
}

/** The curl command Send would run, with variables filled in, ready to copy into a terminal. */
export function CurlPanel({ def, vars, envName }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  useExitTransition(rootRef);
  const certificates = useCertificates();
  const [shell, setShell] = useState<CurlShell>(() => load<CurlShell>(SHELL_KEY, defaultShell(), (x) => x === "bash" || x === "cmd"));
  const [copied, setCopied] = useState(false);
  const [collapsed, setCollapsed] = useState(() => load<boolean>(COLLAPSED_KEY, false) === true);
  useEffect(() => {
    save(COLLAPSED_KEY, collapsed);
  }, [collapsed]);
  useEffect(() => {
    save(SHELL_KEY, shell);
  }, [shell]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  const result = useMemo(() => requestToCurl(def, vars, shell, certificates), [def, vars, shell, certificates]);
  const empty = def.url.trim() === "";
  const shown = useMemo(() => currentMasker()(result.command), [result.command]);
  const hasSecret = shown !== result.command;

  const copy = () => {
    void navigator.clipboard?.writeText(result.command).then(() => setCopied(true));
  };

  return (
    <div ref={rootRef} data-state="open" className={collapsed ? "curl-panel rr-curl-reveal collapsed" : "curl-panel rr-curl-reveal"} aria-label="cURL command">
      <div className="curl-head">
        <Tabs variant="segmented" size="sm" value={shell} onValueChange={(v) => setShell(v as CurlShell)} className="gap-0">
          <TabsList aria-label="Terminal">
            {SHELLS.map((s) => (
              <TabsTrigger key={s} value={s} className="px-2">
                {CURL_SHELL_LABELS[s]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <span className="muted small">{envName ? `values from ${envName}` : "no environment"}</span>
        <span className="flex-gap" />
        <Button variant="ghost" size="xs" onClick={copy} disabled={empty || !result.command} title="Copy the command">
          {copied ? <Check className="size-3 text-success" aria-hidden /> : <Copy className="size-3" aria-hidden />}
          {copied ? "Copied" : "Copy"}
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          className="curl-collapse"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand cURL" : "Collapse cURL"}
          title={collapsed ? "Expand cURL" : "Collapse cURL"}
        >
          <ChevronDown className={`size-3.5 transition-transform duration-150 ${collapsed ? "-rotate-90" : ""}`} aria-hidden />
        </Button>
      </div>
      <Collapse open={!collapsed}>
        <div className="curl-body">
          {empty ? (
            <p className="muted small">Enter a URL to see the command.</p>
          ) : result.command && (
            <pre className="curl-command">
              <RainbowText text={shown} language="plain" />
            </pre>
          )}
          {!empty && hasSecret && <p className="muted small">Secret values are hidden here. Copy puts the real command on your clipboard.</p>}
          {!empty && result.unresolved.length > 0 && (
            <p className="warning small">
              No value for{" "}
              {result.unresolved.map((n) => (
                <code key={n} className="var-chip">{`{{${n}}}`}</code>
              ))}
              {result.command ? ", so " + (result.unresolved.length === 1 ? "it stays" : "they stay") + " in the command as written." : "."}
            </p>
          )}
          {!empty && result.notes.map((n, index) => (
            <p key={n} className={!result.command && index === 0 ? "warning small" : "muted small"}>
              {n}
            </p>
          ))}
        </div>
      </Collapse>
    </div>
  );
}
