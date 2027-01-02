import { createContext, useContext } from "react";
import type * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { cn } from "@/lib/utils";

type TabsVariant = "underline" | "segmented";
type TabsSize = "md" | "sm";

const TabsContext = createContext<{ variant: TabsVariant; size: TabsSize }>({
  variant: "segmented",
  size: "md",
});

type TabsProps = React.ComponentProps<typeof TabsPrimitive.Root> & {
  variant?: TabsVariant;
  size?: TabsSize;
};

function Tabs({
  className,
  variant = "segmented",
  size = "md",
  ...props
}: TabsProps) {
  return (
    <TabsContext.Provider value={{ variant, size }}>
      <TabsPrimitive.Root
        data-slot="tabs"
        data-variant={variant}
        className={cn(
          variant === "underline" ? "flex flex-col min-w-0" : "flex flex-col gap-2",
          className,
        )}
        {...props}
      />
    </TabsContext.Provider>
  );
}

type TabsListProps = React.ComponentProps<typeof TabsPrimitive.List> & {
  variant?: TabsVariant;
  size?: TabsSize;
};

function TabsList({
  className,
  variant: variantProp,
  size: sizeProp,
  ...props
}: TabsListProps) {
  const ctx = useContext(TabsContext);
  const variant = variantProp ?? ctx.variant;
  const size = sizeProp ?? ctx.size;

  return (
    <TabsContext.Provider value={{ variant, size }}>
      <TabsPrimitive.List
        data-slot="tabs-list"
        data-variant={variant}
        data-size={size}
        className={cn(
          variant === "underline"
            ? "relative inline-flex h-[calc(36px*var(--ui-scale,1))] w-full items-stretch justify-start gap-1 rounded-none border-0 border-b border-[var(--border-hairline)] bg-transparent p-0 text-muted-foreground"
            : cn(
                "inline-flex w-fit flex-none items-center gap-0.5 rounded-md border border-[var(--border-hairline)] bg-[var(--surface-recessed)] p-0.5 text-muted-foreground",
                size === "sm"
                  ? "h-[calc(26px*var(--ui-scale,1))]"
                  : "h-[calc(28px*var(--ui-scale,1))]",
              ),
          className,
        )}
        {...props}
      />
    </TabsContext.Provider>
  );
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  const { variant } = useContext(TabsContext);

  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      data-variant={variant}
      className={cn(
        variant === "underline"
          ? "relative inline-flex h-full flex-none cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-none border-0 bg-transparent px-2.5 text-xs font-medium text-muted-foreground shadow-none outline-none transition-colors duration-120 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/65 disabled:pointer-events-none disabled:opacity-45 data-[state=active]:text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:-bottom-px after:h-[2px] after:bg-[var(--accent)] after:opacity-0 after:transition-opacity after:duration-120 data-[state=active]:after:opacity-100 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5"
          : "inline-flex h-full flex-none cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[4px] border border-transparent px-2.5 text-xs font-medium text-muted-foreground shadow-none outline-none transition-[background-color,border-color,color,box-shadow] duration-120 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/65 disabled:pointer-events-none disabled:opacity-45 data-[state=active]:border-[var(--border)] data-[state=active]:bg-[var(--surface-elevated)] data-[state=active]:text-foreground data-[state=active]:shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05),0_1px_2px_0_rgba(1,4,9,0.28)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("flex-1 outline-none", className)}
      {...props}
    />
  );
}

export {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  type TabsListProps,
  type TabsProps,
  type TabsSize,
  type TabsVariant,
};
