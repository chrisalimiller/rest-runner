import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { formatKeys, isMacPlatform, SHORTCUT_GROUPS, SHORTCUTS } from "../../lib/shortcuts";
import "./shell.css";

/** The hotkey cheat sheet, straight from the shortcut registry. Used by the shortcuts dialog and About. */
export function ShortcutsList() {
  const mac = isMacPlatform();
  return (
    <>
      {SHORTCUT_GROUPS.map((group, gi) => (
        <section key={group} aria-label={group}>
          {gi > 0 && <Separator className="my-2 bg-border/60" />}
          <h4 className="shortcuts-group text-xs font-medium text-muted-foreground">{group}</h4>
          <dl className="shortcuts-list">
            {SHORTCUTS.filter((s) => s.group === group).map((s) => (
              <div key={s.id} className="shortcuts-row py-1">
                <dt className="text-[13px] text-foreground">{s.label}</dt>
                <dd>
                  <Kbd>{formatKeys(s.keys, mac)}</Kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </>
  );
}
