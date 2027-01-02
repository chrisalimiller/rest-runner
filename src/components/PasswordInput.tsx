import { useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** A password field with a show/hide button. Hidden by default; the choice is not saved. */
export function PasswordInput({ className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="password-input relative flex items-center">
      <Input
        {...props}
        className={cn("pr-8", className)}
        type={shown ? "text" : "password"}
        spellCheck={false}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="icon-btn password-toggle absolute right-1 text-muted-foreground hover:text-foreground"
        onClick={() => setShown((s) => !s)}
        aria-pressed={shown}
        aria-label="Show password"
        title={shown ? "Hide password" : "Show password"}
      >
        {shown ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </Button>
    </div>
  );
}
