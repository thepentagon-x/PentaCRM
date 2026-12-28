'use client';
import { DEFAULT_APPEARANCE, THEME_COLORS, type Appearance, type ColorChoice } from '@pentacrm/contracts';
import { Badge, Button, Section, Segmented, Switch, Tooltip, cn } from '@pentacrm/ui';
import { Check, Monitor, Moon, Pipette, Sun, Target } from 'lucide-react';
import { useId } from 'react';
import { useAppearance } from '@/hooks/use-appearance';
import { SettingsHeading } from './layout';

type Slot = 'primary' | 'secondary' | 'tertiary';
const SLOTS: { key: Slot; label: string; use: string }[] = [
  { key: 'primary', label: 'Primary color', use: 'Buttons, switches and links' },
  { key: 'secondary', label: 'Secondary color', use: 'What is selected: the menu, rows and views' },
  { key: 'tertiary', label: 'Tertiary color', use: 'Counts, unread marks and bars in reports' },
];
const NAMED: [string, string][] = Object.entries(THEME_COLORS);

export function AppearancePage() {
  const { look, change } = useAppearance();
  const allMono = SLOTS.every((s) => look[s.key].isMono);
  const setAllMono = (isMono: boolean) =>
    change(Object.fromEntries(SLOTS.map((s) => [s.key, { ...look[s.key], isMono }])) as Partial<Appearance>);
  return (
    <>
      <SettingsHeading
        title="Appearance"
        intro="Only you see this. Changes show at once and are saved for every device you use."
      />
      <div className="grid max-w-2xl gap-4">
        <Section
          id="theme"
          title="Theme"
          hint="Match device follows the light or dark setting of your computer or phone."
        >
          <div className="p-4">
            <Segmented
              label="Theme"
              value={look.mode}
              onChange={(mode) => change({ mode })}
              options={[
                { value: 'light', label: 'Light', icon: <Sun /> },
                { value: 'dark', label: 'Dark', icon: <Moon /> },
                { value: 'system', label: 'Match device', icon: <Monitor /> },
              ]}
            />
          </div>
        </Section>
        <Section
          id="colors"
          title="Colors"
          hint="A color that would be hard to read is made a little darker or lighter. Stages, tags and warnings keep theirs, because those have a meaning."
          action={
            <Button size="sm" variant="ghost" onClick={() => change({ ...DEFAULT_APPEARANCE, mode: look.mode })}>
              Reset to blue
            </Button>
          }
        >
          {SLOTS.map((s) => (
            <ColorRow
              key={s.key}
              label={s.label}
              use={s.use}
              choice={look[s.key]}
              onChange={(choice) => change({ [s.key]: choice })}
            />
          ))}
          <label className="flex items-center gap-3 px-4 py-3">
            <Switch checked={allMono} onCheckedChange={setAllMono} />
            <span>
              <span className="block font-medium">All black and white</span>
              <span className="text-[13px] text-muted">Your colors come back when you turn this off.</span>
            </span>
          </label>
        </Section>
        <Preview />
      </div>
    </>
  );
}

function ColorRow(p: { label: string; use: string; choice: ColorChoice; onChange: (choice: ColorChoice) => void }) {
  const id = useId();
  const { color, isMono } = p.choice;
  const isOwn = !NAMED.some(([, value]) => value === color);
  const ring = 'outline-2 outline-offset-2 outline-ink outline-solid';
  return (
    <fieldset className="border-b px-4 py-4">
      <legend className="sr-only">{p.label}</legend>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div>
          <p className="font-medium">{p.label}</p>
          <p className="text-[13px] text-muted">{p.use}</p>
        </div>
        <label className="flex items-center gap-2 text-[13px]">
          Black and white
          <Switch
            aria-label={`${p.label} in black and white`}
            checked={isMono}
            onCheckedChange={(next) => p.onChange({ color, isMono: next })}
          />
        </label>
      </div>
      <div className={cn('mt-3 flex flex-wrap items-center gap-3', isMono && 'opacity-50')}>
        {NAMED.map(([name, value]) => {
          const chosen = value === color && !isMono;
          return (
            <Tooltip key={name} label={name}>
              <label
                className={cn(
                  'relative grid size-7 cursor-pointer place-items-center rounded-full text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent',
                  chosen && ring,
                )}
                style={{ background: value }}
              >
                <input
                  type="radio"
                  name={id}
                  aria-label={name}
                  className="absolute inset-0 cursor-pointer opacity-0"
                  checked={chosen}
                  onChange={() => p.onChange({ color: value, isMono: false })}
                />
                {chosen && <Check aria-hidden className="size-4" />}
              </label>
            </Tooltip>
          );
        })}
        <label
          className={cn(
            'relative flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-[13px] hover:bg-hover has-focus-visible:outline-2 has-focus-visible:outline-accent',
            isOwn && !isMono && ring,
          )}
        >
          {isOwn ? (
            <span aria-hidden className="size-3.5 rounded-full border" style={{ background: color }} />
          ) : (
            <Pipette aria-hidden className="size-3.5" />
          )}
          Any color
          <input
            type="color"
            aria-label={`${p.label}: any color`}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            value={color}
            onChange={(e) => p.onChange({ color: e.target.value, isMono: false })}
          />
        </label>
      </div>
    </fieldset>
  );
}

/** Each part uses one color for its real job. Nothing in it can be pressed. */
const Preview = () => (
  <Section title="Preview">
    <div aria-hidden inert className="grid gap-4 p-4 sm:grid-cols-3">
      <div className="grid content-start justify-items-start gap-2">
        <p className="text-[13px] text-muted">Primary</p>
        <Button variant="primary">Save lead</Button>
        <span className="link">Open the deal</span>
      </div>
      <div className="grid content-start gap-2">
        <p className="text-[13px] text-muted">Secondary</p>
        <p className="flex items-center gap-2 rounded-md bg-select-soft px-2 py-1 font-medium text-select">
          <Target className="size-4" /> Leads
        </p>
        <p className="flex items-center gap-2 px-2">
          Follow up <Badge tone="violet">Qualified</Badge>
        </p>
      </div>
      <div className="grid content-start gap-2">
        <p className="text-[13px] text-muted">Tertiary</p>
        <p>
          Unread <span className="rounded-full bg-mark px-1.5 text-xs font-medium text-on-fill">3</span>
        </p>
        <span className="h-2 w-4/5 rounded-r-sm bg-mark" />
        <span className="h-2 w-2/5 rounded-r-sm bg-mark" />
      </div>
    </div>
  </Section>
);
