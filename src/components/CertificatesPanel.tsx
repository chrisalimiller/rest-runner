import { useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useSidePanelSlot } from "./shell/SidePanelSlot";
import { EXPIRY_WARNING_DAYS, matchCertificate, type CertificateEntry } from "../lib/certificates";
import { openCertificates } from "../lib/certificatesDialog";
import { isTauri } from "../lib/http";
import { useRequestStatus } from "../lib/requestStatus";
import { closeSidePanel, useSidePanels } from "../lib/sidePanels";
import { ADDING, useCertificates } from "./CertificatesDialog";
import { ExitAside } from "./ExitAside";
import "./certificates.css";
import "./panelsSidebarMotion.css";
import { formatDate } from "../lib/format";

const DAY_MS = 86_400_000;

/** The soonest expiry (Unix seconds) among an entry's client certificate and CA, or null. */
function expiryOf(entry: CertificateEntry): number | null {
  const times = [entry.client?.details.notAfter, entry.ca?.details.notAfter].filter((n): n is number => typeof n === "number");
  return times.length > 0 ? Math.min(...times) : null;
}

/** An amber "expires in N d" pill within 30 days, or "expired". */
function ExpiryPill({ notAfter }: { notAfter: number | null }) {
  if (notAfter === null) return null;
  const ms = notAfter * 1000 - Date.now();
  if (ms < 0) return <Badge variant="destructive" className="cert-badge expired px-1.5 py-0 text-[10px]">expired</Badge>;
  if (ms >= EXPIRY_WARNING_DAYS * DAY_MS) return null;
  return <Badge variant="warning" className="cert-badge soon px-1.5 py-0 text-[10px]">expires in {Math.ceil(ms / DAY_MS)} d</Badge>;
}

interface Props {
  /** A request is on screen, so the panel says which certificate it uses. */
  showsRequest: boolean;
}

/** The Certificates side panel: the certificate this request uses, every stored certificate, and the way into the full dialog. */
export function CertificatesPanel({ showsRequest }: Props) {
  const { certificates: open } = useSidePanels();
  const entries = useCertificates();
  const request = useRequestStatus();
  const slot = useSidePanelSlot();
  const ref = useRef<HTMLElement>(null);

  const close = () => {
    if (ref.current?.contains(document.activeElement)) document.querySelector<HTMLElement>("[data-certificates-trigger]")?.focus();
    closeSidePanel("certificates");
  };

  if (!open || !slot) return null;

  const showRequest = showsRequest && !!request && request.url !== "";
  const match = showRequest ? matchCertificate(request.url, entries) : null;
  const desktop = isTauri();

  return createPortal(
    <ExitAside
      ref={ref}
      id="certificates-panel"
      className="certs-panel docked rr-overlay-panel"
      aria-label="Certificates"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div className="certs-panel-head">
        <strong>Certificates</strong>
        <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" onClick={close} aria-label="Close Certificates" title="Close (Esc)">
          <X className="size-3.5" />
        </Button>
      </div>

      <div className="certs-panel-body">
        {showRequest && match && (
          <section className="certs-panel-section">
            <h4 className="section-title">This request</h4>
            {match.insecure ? (
              <p className="muted small">A certificate matches this address, but certificates are only used for https.</p>
            ) : match.client ? (
              <Card className="certs-this gap-0 py-2.5 shadow-none">
                <CardContent className="px-3 text-xs">
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="certs-this-name h-auto p-0 font-medium text-foreground hover:text-primary hover:underline"
                    onClick={() => openCertificates(match.client!.id)}
                    title="Open this certificate"
                  >
                    {match.client.name || "(unnamed)"}
                  </Button>
                  <div className="muted small">
                    matched <code>{match.clientPattern}</code>
                  </div>
                  <div className="small mt-1 flex flex-wrap items-center gap-1.5">
                    <span>expires <code>{formatDate(match.client.client!.details.notAfter * 1000)}</code></span>
                    <ExpiryPill notAfter={match.client.client!.details.notAfter} />
                  </div>
                </CardContent>
              </Card>
            ) : match.cas.length > 0 ? (
              <p className="muted small">No client certificate. Trusts the CA of {match.cas.map((c) => c.name || "(unnamed)").join(", ")}.</p>
            ) : (
              <p className="muted small">No certificate matches this address.</p>
            )}
            {(match.client || request.skipped) && (
              <div className="certs-skip mt-2 flex items-center gap-2">
                <Checkbox id="cert-skip-req" checked={request.skipped} disabled={!request.onSkip} onCheckedChange={(c) => request.onSkip?.(c === true)} />
                <Label htmlFor="cert-skip-req" className="cursor-pointer text-xs font-normal text-foreground">
                  Send without a certificate
                </Label>
              </div>
            )}
          </section>
        )}

        <section className="certs-panel-section">
          <h4 className="section-title">All certificates</h4>
          {entries.length === 0 ? (
            <p className="muted small">Nothing imported yet.</p>
          ) : (
            <ul className="certs-list">
              {entries.map((e) => (
                <li key={e.id}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="certs-row h-auto w-full justify-start gap-2 rounded-md px-2 py-1.5 text-left font-normal"
                    onClick={() => openCertificates(e.id)}
                  >
                    <span className="certs-row-name">{e.name || "(unnamed)"}</span>
                    {e.ca && !e.client && <Badge variant="secondary" className="tag px-1.5 py-0 text-[10px]">CA</Badge>}
                    <ExpiryPill notAfter={expiryOf(e)} />
                    <code className="certs-row-pattern">{e.patterns[0] ?? ""}</code>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="certs-panel-foot flex items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => openCertificates()}>
          Manage…
        </Button>
        <Button type="button" variant="secondary" size="sm" disabled={!desktop} onClick={() => openCertificates(ADDING)} title={desktop ? undefined : "Importing certificates needs the desktop app"}>
          + Add certificate or CA
        </Button>
      </div>
    </ExitAside>,
    slot,
  );
}
