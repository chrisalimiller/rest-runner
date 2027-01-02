import { Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { matchCertificate } from "../../lib/certificates";
import { openCertificates } from "../../lib/certificatesDialog";
import { isTauri } from "../../lib/http";
import { useCertificates } from "../CertificatesDialog";

interface Props {
  /** The final URL, with variables and query params filled in. */
  url: string;
  /** This request is set to leave out the client certificate. */
  skipped: boolean;
  onSkip: (skip: boolean) => void;
}

/**
 * Shows which imported certificate Send will use for the resolved URL, and lets the request leave
 * the client certificate out. Test cases and flow steps use the same editor, so they get it too.
 */
export function CertificateChip({ url, skipped, onSkip }: Props) {
  const entries = useCertificates();
  if (!isTauri() || entries.length === 0 || !url) return null;
  const match = matchCertificate(url, entries);

  if (match.insecure) {
    return (
      <Badge
        variant="warning"
        className="cert-chip warn gap-1 py-0.5 text-[11px] font-medium"
        title="A certificate matches this address, but certificates are only used for https."
      >
        <Lock className="size-3" aria-hidden /> Certificate not used: http
      </Badge>
    );
  }
  if (match.client) {
    const name = match.client.name || "(unnamed)";
    return (
      <>
        <Button
          variant={skipped ? "outline" : "secondary"}
          size="xs"
          className={`cert-chip h-5 gap-1 rounded-full px-2 py-0 text-[11px] font-medium ${skipped ? "off text-muted-foreground" : ""}`}
          onClick={() => openCertificates(match.client!.id)}
          title={`${skipped ? "Left out for this request" : "Sent with this request"}: ${name} (matched ${match.clientPattern}). Click to open it.`}
        >
          <Lock className="size-3" aria-hidden /> {skipped ? `Cert off: ${name}` : `Cert: ${name}`}
        </Button>
        <Button
          variant="link"
          size="xs"
          className="h-auto p-0 text-[11px]"
          onClick={() => onSkip(!skipped)}
          title="Applies to this request only. A matching CA is still trusted."
        >
          {skipped ? "Use certificate" : "Send without"}
        </Button>
      </>
    );
  }
  if (match.cas.length > 0) {
    return (
      <Button
        variant="secondary"
        size="xs"
        className="cert-chip h-5 gap-1 rounded-full px-2 py-0 text-[11px] font-medium"
        onClick={() => openCertificates(match.cas[0].id)}
        title={`Trusts the CA of ${match.cas.map((c) => c.name).join(", ")} for this address.`}
      >
        <Lock className="size-3" aria-hidden /> CA: {match.cas[0].name}
      </Button>
    );
  }
  return null;
}
