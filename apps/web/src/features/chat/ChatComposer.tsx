'use client';

import { SendHorizonal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type FormEvent, type KeyboardEvent } from 'react';

import { CHAT_MESSAGE_MAX_LENGTH } from '@mediagent/shared';

import { Button } from '@/components/ui/Button';

interface ChatComposerProps {
  disabled: boolean;
  /** Defaults suit the patient chat; the reception inbox passes its own. */
  id?: string;
  label?: string;
  placeholder?: string;
  /** Resolves false when the message could not be sent (it then stays in the box). */
  onSend: (text: string) => Promise<boolean>;
}

/** The message box. Enter sends, Shift+Enter starts a new line. */
export function ChatComposer({
  disabled,
  onSend,
  id = 'chat-message',
  label,
  placeholder,
}: ChatComposerProps) {
  const t = useTranslations('chat');
  const [text, setText] = useState('');

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const value = text.trim();
    if (!value || disabled) return;
    setText('');
    if (!(await onSend(value))) setText(value);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="sticky bottom-0 flex items-end gap-2 rounded-xl border border-line bg-surface p-2 shadow-sm"
    >
      <label htmlFor={id} className="sr-only">
        {label ?? t('messageLabel')}
      </label>
      <textarea
        id={id}
        rows={1}
        value={text}
        maxLength={CHAT_MESSAGE_MAX_LENGTH}
        placeholder={placeholder ?? t('placeholder')}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        className="max-h-40 min-h-11 flex-1 resize-none rounded-lg bg-transparent px-3 py-2.5 text-base text-ink placeholder:text-ink-muted focus-visible:ring-2 focus-visible:ring-brand-700 focus-visible:outline-none"
      />
      <Button type="submit" disabled={disabled || !text.trim()} aria-label={t('send')}>
        <SendHorizonal aria-hidden="true" className="size-4" />
        <span className="hidden sm:inline">{t('send')}</span>
      </Button>
    </form>
  );
}
