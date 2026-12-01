'use client';

import { useState, useRef, useCallback, useEffect, type KeyboardEvent, type ChangeEvent } from 'react';
import { SendHorizontal, Square, Paperclip, X, FileText } from 'lucide-react';
import type { AttachmentInput } from '@/lib/types';
import type { FailedDraft } from '@/hooks/useChat';
import { cn, fileToBase64 } from '@/lib/utils';
import {
  ACCEPTED_MIME_TYPES,
  MAX_ATTACHMENTS,
  MAX_TOTAL_SIZE,
  isAcceptedMimeType,
} from '@/lib/attachments';

const ACCEPTED = ACCEPTED_MIME_TYPES.join(',');

interface Props {
  onSend: (message: string, attachments: AttachmentInput[]) => void;
  /** True while a reply is streaming: input is locked and the send button becomes stop. */
  disabled: boolean;
  onStop?: () => void;
  /** A message that failed to send; put back into the input when it changes. */
  restoreDraft?: FailedDraft | null;
}

export function ChatInput({ onSend, disabled, onStop, restoreDraft }: Props) {
  const [value, setValue] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<AttachmentInput[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!restoreDraft) return;
    setValue(restoreDraft.text);
    setPendingAttachments(restoreDraft.attachments);
    const el = textareaRef.current;
    if (el) {
      // Resize to the restored text once it has rendered, then put the cursor at the end.
      requestAnimationFrame(() => {
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      });
    }
  }, [restoreDraft]);

  const handleSend = useCallback(() => {
    if ((!value.trim() && pendingAttachments.length === 0) || disabled) return;
    onSend(value.trim(), pendingAttachments);
    setValue('');
    setPendingAttachments([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
  }, [value, pendingAttachments, disabled, onSend]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleInput = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const handleFileChange = useCallback(async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    let total = pendingAttachments.reduce((sum, a) => sum + a.size, 0);
    let count = pendingAttachments.length;
    for (const file of files) {
      if (!isAcceptedMimeType(file.type)) {
        alert(`${file.name}: 이미지(PNG, JPEG, WebP, GIF)와 .txt 파일만 첨부할 수 있습니다.`);
        continue;
      }
      if (count >= MAX_ATTACHMENTS) {
        alert(`첨부 파일은 최대 ${MAX_ATTACHMENTS}개까지 가능합니다.`);
        break;
      }
      if (total + file.size > MAX_TOTAL_SIZE) {
        alert(`${file.name}: 첨부 파일은 합계 3MB까지 가능합니다.`);
        continue;
      }
      total += file.size;
      count += 1;
      try {
        const data = await fileToBase64(file);
        setPendingAttachments((prev) => [
          ...prev,
          { mimeType: file.type, fileName: file.name, data, size: file.size },
        ]);
      } catch {
        console.error('Failed to read file:', file.name);
      }
    }
    e.target.value = '';
  }, [pendingAttachments]);

  const removeAttachment = useCallback((index: number) => {
    setPendingAttachments((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const canSend = (value.trim() || pendingAttachments.length > 0) && !disabled;

  return (
    <div className="border-t border-[var(--border-subtle)] px-4 py-3 bg-background">
      <div className="flex flex-col gap-2 max-w-2xl mx-auto">
        {/* Attachment previews */}
        {pendingAttachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {pendingAttachments.map((att, i) => (
              <div key={i} className="relative group">
                {att.mimeType.startsWith('image/') ? (
                  <div className="relative w-16 h-16 rounded-xl overflow-hidden border border-[var(--border-subtle)]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`data:${att.mimeType};base64,${att.data}`}
                      alt={att.fileName}
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--bg-surface-alt)] border border-[var(--border-subtle)] text-xs text-foreground/70 max-w-[140px]">
                    <FileText size={14} className="shrink-0" />
                    <span className="truncate">{att.fileName}</span>
                  </div>
                )}
                <button
                  onClick={() => removeAttachment(i)}
                  className={cn(
                    'absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full',
                    'bg-foreground text-background flex items-center justify-center',
                    'opacity-0 group-hover:opacity-100 transition-opacity'
                  )}
                >
                  <X size={10} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Input row */}
        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED}
            multiple
            className="hidden"
            onChange={handleFileChange}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled}
            className={cn(
              'p-2.5 rounded-xl border border-[var(--border-subtle)]',
              'bg-surface text-muted hover:text-foreground hover:bg-[var(--bg-surface-alt)]',
              'disabled:opacity-40 disabled:cursor-not-allowed transition-colors shrink-0'
            )}
            aria-label="파일 첨부"
          >
            <Paperclip size={18} />
          </button>
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            onInput={handleInput}
            placeholder="메시지를 입력하세요..."
            rows={1}
            disabled={disabled}
            inputMode="text"
            enterKeyHint="send"
            className={cn(
              'flex-1 resize-none rounded-2xl border border-[var(--border-subtle)]',
              'bg-surface px-4 py-2.5 text-sm text-foreground',
              'focus:outline-none focus:ring-1 focus:ring-[var(--border-subtle)]',
              'placeholder:text-muted disabled:opacity-50 min-h-[44px]',
              'transition-shadow'
            )}
          />
          <button
            onClick={disabled && onStop ? onStop : handleSend}
            disabled={disabled ? !onStop : !canSend}
            aria-label={disabled ? '답변 생성 중지' : '전송'}
            title={disabled ? '답변 생성 중지' : undefined}
            className={cn(
              'rounded-xl w-11 h-11 flex items-center justify-center shrink-0',
              'bg-accent text-[var(--bg-surface)]',
              'disabled:opacity-40 disabled:cursor-not-allowed',
              'hover:opacity-80 transition-opacity'
            )}
          >
            {disabled ? (
              <Square size={16} fill="currentColor" />
            ) : (
              <SendHorizontal size={18} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
