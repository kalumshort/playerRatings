"use client";

import { useState } from "react";
import { Button } from "@mui/material";

/** Copies a caption, then says so for two seconds. */
export default function CopyCaption({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="small"
      variant="outlined"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 2000);
        } catch {
          // Clipboard blocked: the caption is selectable in the box.
        }
      }}
    >
      {copied ? "Copied" : "Copy caption"}
    </Button>
  );
}
