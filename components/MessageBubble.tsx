"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkCjkFriendly from "remark-cjk-friendly";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import { FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Message } from "@/lib/types";
import { escapeNonMathDollars } from "@/lib/markdown";

interface Props {
  message: Message;
  isStreaming?: boolean;
  streamingContent?: string;
}

export function MessageBubble({
  message,
  isStreaming,
  streamingContent,
}: Props) {
  const isUser = message.role === "USER";
  const content = isStreaming ? (streamingContent ?? "") : message.content;

  return (
    <div
      className={cn("flex w-full", isUser ? "justify-end" : "justify-start")}
    >
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm",
          isUser
            ? "bg-surface rounded-tr-sm text-foreground"
            : "bg-[var(--bg-surface-alt)] rounded-tl-sm text-foreground",
        )}
      >
        {/* Attachment previews (user messages only) */}
        {isUser && message.attachments && message.attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2">
            {message.attachments.map((att) => (
              att.mimeType.startsWith("image/") ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={att.id}
                  src={`data:${att.mimeType};base64,${att.data}`}
                  alt={att.fileName}
                  className="max-h-48 max-w-full rounded-xl object-contain"
                />
              ) : (
                <div
                  key={att.id}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--bg-surface-alt)] rounded-lg text-xs text-foreground/70"
                >
                  <FileText size={14} />
                  {att.fileName}
                </div>
              )
            ))}
          </div>
        )}
        {isUser ? (
          <p className="whitespace-pre-wrap break-words">{content}</p>
        ) : (
          <div
            className={cn(
              "prose prose-sm max-w-none",
              "prose-p:my-1 prose-p:leading-relaxed prose-p:text-foreground",
              "prose-headings:font-semibold prose-headings:mt-3 prose-headings:mb-1 prose-headings:text-foreground",
              "prose-h1:text-lg prose-h2:text-base prose-h3:text-sm",
              "prose-ul:my-1 prose-ol:my-1 prose-li:my-0.5 prose-li:text-foreground",
              "prose-blockquote:border-l-[var(--border-subtle)] prose-blockquote:text-muted",
              "prose-strong:font-semibold prose-strong:text-foreground",
              "prose-code:before:content-none prose-code:after:content-none",
              "prose-code:bg-[var(--bg-surface-alt)] prose-code:text-foreground",
              "prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:text-xs prose-code:font-mono",
              "[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:rounded-none [&_pre_code]:text-inherit",
              "prose-pre:bg-[#2D2A24] dark:prose-pre:bg-[#141311] prose-pre:rounded-xl prose-pre:overflow-x-auto prose-pre:my-2",
              "prose-pre:p-4 prose-pre:text-xs",
              "prose-table:text-xs prose-table:border-collapse",
              "prose-th:border prose-th:border-[var(--border-subtle)] prose-th:px-2 prose-th:py-1 prose-th:bg-[var(--bg-surface-alt)]",
              "prose-td:border prose-td:border-[var(--border-subtle)] prose-td:px-2 prose-td:py-1",
            )}
          >
            <ReactMarkdown
              // remark-math + rehype-katex: models write formulas as $O(n)$ / $$...$$.
              // remark-cjk-friendly: lets **bold** close right before Korean particles
              // (e.g. **$O(N)$**입니다), which plain CommonMark doesn't allow.
              // KaTeX runs before highlighting so math blocks aren't treated as code.
              remarkPlugins={[remarkGfm, remarkMath, remarkCjkFriendly]}
              rehypePlugins={[rehypeKatex, rehypeHighlight]}
              components={{
                pre({ children }) {
                  return (
                    // Always dark, in both themes: the syntax colors (github-dark-dimmed) assume a dark background.
                    <pre className="bg-[#2D2A24] dark:bg-[#141311] rounded-xl overflow-x-auto p-4 text-xs leading-5 my-2">
                      {children}
                    </pre>
                  );
                },
                code({ className, children, ...props }) {
                  const isBlock = className?.startsWith("language-");
                  if (isBlock) {
                    return (
                      <code
                        className={cn(className, "text-xs font-mono text-[#EDE9E0]")}
                        {...props}
                      >
                        {children}
                      </code>
                    );
                  }
                  return (
                    <code
                      className="bg-[var(--bg-surface-alt)] px-1 py-0.5 rounded text-xs font-mono text-foreground"
                      {...props}
                    >
                      {children}
                    </code>
                  );
                },
              }}
            >
              {escapeNonMathDollars(content)}
            </ReactMarkdown>
          </div>
        )}
        {isStreaming && (
          <span className="inline-block w-2 h-4 bg-current ml-0.5 align-middle animate-pulse-slow" />
        )}
      </div>
    </div>
  );
}
