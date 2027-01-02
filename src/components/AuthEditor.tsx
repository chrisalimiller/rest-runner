import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LiteralSecretBanner } from "./shell/LiteralSecretBanner";
import type { Vars } from "../lib/template";
import type { AuthConfig } from "../lib/types";
import { PlaceholderInput } from "./PlaceholderInput";
import { PasswordInput } from "./PasswordInput";

interface Props {
  auth: AuthConfig;
  onChange: (auth: AuthConfig) => void;
  /** Values the placeholders can be filled from. With it, {{placeholders}} are drawn and open the variable card on hover. */
  placeholderVars?: Vars;
  /** Path from findLiteralSecrets (`auth.token`, `auth.password`, `auth.value`) when that field holds a plain-text credential. */
  literalPath?: string;
  /** Moves the plain-text credential into a secret variable of the active environment. Without it the banner has no button. */
  onConvertLiteral?: () => void;
  /** Name of the active environment; the convert button is disabled without one. */
  envName?: string;
}

const LABELS: Record<AuthConfig["type"], string> = {
  none: "No auth",
  bearer: "Bearer token",
  basic: "Basic auth",
  apikey: "API key",
};

function defaultsFor(type: AuthConfig["type"]): AuthConfig {
  switch (type) {
    case "bearer":
      return { type, token: "" };
    case "basic":
      return { type, username: "", password: "" };
    case "apikey":
      return { type, key: "", value: "", addTo: "header" };
    default:
      return { type: "none" };
  }
}

export function AuthEditor({ auth, onChange, placeholderVars, literalPath, onConvertLiteral, envName }: Props) {
  const hintId = useId();
  /** The warn-only banner, directly under the field that holds a plain-text credential. */
  const banner = (path: string, label: string) =>
    literalPath === path ? <LiteralSecretBanner id={hintId} label={label} onConvert={onConvertLiteral} envName={envName} /> : null;
  const described = (path: string) => (literalPath === path ? { "aria-describedby": hintId } : {});
  /** A text field that draws placeholders when it can. */
  const text = (value: string, onValue: (v: string) => void, extra: { placeholder?: string; "aria-describedby"?: string } = {}) =>
    placeholderVars ? (
      <PlaceholderInput value={value} vars={placeholderVars} onChange={onValue} spellCheck={false} {...extra} />
    ) : (
      <Input value={value} onChange={(e) => onValue(e.target.value)} spellCheck={false} {...extra} />
    );

  return (
    <div className="auth flex flex-col gap-3">
      <div className="field">
        <Label className="text-xs text-muted-foreground">Type</Label>
        <Select value={auth.type} onValueChange={(v) => onChange(defaultsFor(v as AuthConfig["type"]))}>
          <SelectTrigger className="w-full max-w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(LABELS).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {auth.type === "none" && <p className="muted text-xs text-muted-foreground">This request does not use any authorization.</p>}

      {auth.type === "bearer" && (
        <>
          <div className="field">
            <Label className="text-xs text-muted-foreground">Token</Label>
            {text(auth.token, (token) => onChange({ ...auth, token }), { placeholder: "Token or {{variable}}", ...described("auth.token") })}
          </div>
          {banner("auth.token", "Token")}
        </>
      )}

      {auth.type === "basic" && (
        <>
          <div className="field">
            <Label className="text-xs text-muted-foreground">Username</Label>
            {text(auth.username, (username) => onChange({ ...auth, username }))}
          </div>
          <div className="field">
            <Label className="text-xs text-muted-foreground">Password</Label>
            <PasswordInput
              {...described("auth.password")}
              value={auth.password}
              onChange={(e) => onChange({ ...auth, password: e.target.value })}
            />
          </div>
          {banner("auth.password", "Password")}
        </>
      )}

      {auth.type === "apikey" && (
        <>
          <div className="field">
            <Label className="text-xs text-muted-foreground">Key</Label>
            {text(auth.key, (key) => onChange({ ...auth, key }), { placeholder: "X-API-Key" })}
          </div>
          <div className="field">
            <Label className="text-xs text-muted-foreground">Value</Label>
            {text(auth.value, (value) => onChange({ ...auth, value }), described("auth.value"))}
          </div>
          {banner("auth.value", "API key value")}
          <div className="field">
            <Label className="text-xs text-muted-foreground">Add to</Label>
            <Select value={auth.addTo} onValueChange={(v) => onChange({ ...auth, addTo: v as "header" | "query" })}>
              <SelectTrigger className="w-full max-w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="header">Header</SelectItem>
                <SelectItem value="query">Query params</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}

      {auth.type !== "none" && (
        <p className="muted small text-xs text-muted-foreground">A header you add yourself on the Headers tab takes priority over this.</p>
      )}
    </div>
  );
}
