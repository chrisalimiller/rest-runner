import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CsvData } from "../lib/csv";

/** The first rows of a loaded CSV as a grid, with a count of the rest. */
export function CsvPreview({ csv, rows = 5 }: { csv: CsvData; rows?: number }) {
  if (csv.rows.length === 0) return null;
  return (
    <div className="csv-preview overflow-hidden rounded-md border border-border">
      <Table className="results">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10">#</TableHead>
            {csv.headers.map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {csv.rows.slice(0, rows).map((r, i) => (
            <TableRow key={i}>
              <TableCell className="text-xs text-muted-foreground tabular-nums">{i + 1}</TableCell>
              {csv.headers.map((h) => (
                <TableCell key={h} className="font-mono text-xs">{r[h]}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {csv.rows.length > rows && (
        <p className="muted small border-t border-border/60 bg-card/50 px-3 py-1.5">
          …and {csv.rows.length - rows} more rows
        </p>
      )}
    </div>
  );
}
