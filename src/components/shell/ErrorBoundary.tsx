import { Component, type ErrorInfo, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { clearViewState } from "../../lib/storage";
import { AlertIcon } from "./Icons";
import "./shell.css";

interface State {
  error: Error | null;
}

/**
 * Catches a render crash anywhere in the app and shows a way out, instead of a blank window.
 * "Reset view state" clears only what the screen remembers (open sections, the draft, what was open);
 * collections, environments, suites, flows and runs are kept.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("REST Runner crashed:", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="first-run bg-background text-foreground" role="alert">
        <Card className="first-run-card border-border bg-card shadow-xl shadow-black/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-xl tracking-tight text-foreground">Something went wrong</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <p className="muted text-sm text-muted-foreground">
              REST Runner hit an error it could not recover from. Your saved collections, environments, test suites and flows are not affected.
            </p>
            <Alert variant="destructive">
              <AlertIcon size={15} />
              <AlertDescription className="w-full">
                <pre className="crash-message w-full border-0 bg-transparent p-0 font-mono text-xs text-destructive">
                  {error.message || String(error)}
                </pre>
              </AlertDescription>
            </Alert>
            <p className="muted text-sm text-muted-foreground">
              If reloading does not help, reset the view state: the request being edited and the remembered layout are cleared, nothing you saved is.
            </p>
          </CardContent>
          <CardFooter className="crash-actions gap-2">
            <Button onClick={() => window.location.reload()}>
              Reload
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                clearViewState();
                window.location.reload();
              }}
            >
              Reset view state and reload
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }
}
