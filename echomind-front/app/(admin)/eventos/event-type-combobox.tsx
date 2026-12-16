"use client";

import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";

import { cn } from "@/lib/utils";

interface EventTypeComboboxProps {
  id: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  maxLength: number;
  placeholder?: string;
  describedBy?: string;
  contentClassName?: string;
}

const normalize = (text: string) => text.trim().toLocaleLowerCase("pt-BR");

/** Campo de tipo com o visual do Select de curso: lista própria e texto livre. */
export function EventTypeCombobox({
  id, value, options, onChange, maxLength, placeholder, describedBy, contentClassName,
}: EventTypeComboboxProps) {
  const listId = useId();
  const anchor = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(true);
  const [active, setActive] = useState(-1);

  const visible = useMemo(() => {
    const term = normalize(value);
    if (showAll || !term) return options;
    return options.filter((option) => normalize(option).includes(term));
  }, [options, showAll, value]);

  const openList = (all: boolean) => {
    setShowAll(all);
    const selected = options.findIndex((option) => normalize(option) === normalize(value));
    setActive(all ? selected : -1);
    setOpen(true);
  };

  const choose = (option: string) => {
    onChange(option);
    setOpen(false);
    setShowAll(true);
    input.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { openList(true); return; }
      if (visible.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + visible.length) % visible.length);
    } else if (event.key === "Enter" && open && active >= 0 && visible[active]) {
      event.preventDefault();
      choose(visible[active]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const expanded = open && visible.length > 0;

  return (
    <PopoverPrimitive.Root open={expanded} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor asChild>
        <div ref={anchor} className="relative w-full min-w-0 flex-1">
          <input
            ref={input}
            id={id}
            type="text"
            role="combobox"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
            aria-describedby={describedBy}
            autoComplete="off"
            maxLength={maxLength}
            placeholder={placeholder}
            value={value}
            onChange={(event) => { onChange(event.target.value); setShowAll(false); setActive(-1); setOpen(true); }}
            onClick={() => { if (!open) openList(true); }}
            onKeyDown={onKeyDown}
            className="flex h-11 w-full min-w-0 rounded-sm border border-muted-foreground/70 bg-card py-2 pr-10 pl-3 text-sm leading-5 text-card-foreground shadow-xs outline-none transition-[color,box-shadow] motion-reduce:transition-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          />
          <button
            type="button"
            tabIndex={-1}
            aria-label="Mostrar tipos"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => { if (expanded) setOpen(false); else openList(true); input.current?.focus(); }}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground"
          >
            <ChevronDownIcon aria-hidden="true" className="size-4" />
          </button>
        </div>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          role="presentation"
          align="start"
          sideOffset={4}
          collisionPadding={16}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target instanceof Node && anchor.current?.contains(event.target)) event.preventDefault();
          }}
          className={cn(
            "z-50 max-h-[min(18rem,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) min-w-[8rem] overflow-x-hidden overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-hidden data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
            contentClassName
          )}
        >
          <ul id={listId} role="listbox" aria-label="Tipos de evento">
            {visible.map((option, index) => {
              const selected = normalize(option) === normalize(value);
              return (
                <li
                  key={option}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={selected}
                  data-state={selected ? "checked" : undefined}
                  data-active={index === active || undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => setActive(index)}
                  onClick={() => choose(option)}
                  className="relative flex min-h-9 w-full cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm select-none max-md:min-h-11 [@media(pointer:coarse)]:min-h-11 [overflow-wrap:anywhere] data-[active]:bg-accent data-[active]:text-accent-foreground"
                >
                  {option}
                  {selected && (
                    <span className="absolute right-2 flex size-3.5 items-center justify-center">
                      <CheckIcon aria-hidden="true" className="size-4" />
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
