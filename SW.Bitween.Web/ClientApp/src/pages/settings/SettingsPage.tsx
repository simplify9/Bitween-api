import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { api, resetAppConfig, type AiCandidate, type SettingRow } from "../../api";
import { useSessionCan } from "../../auth/useSessionCan";
import { PageHeader } from "../../components/layout/PageHeader";
import { HistoryCard } from "../../components/config/HistoryCard";
import { Badge, Button, LoadingBlock, ProblemText } from "../../components/ui/basics";
import { Checkbox, Select, TextInput } from "../../components/ui/forms";
import { UnsavedBar } from "../../components/ui/Panel";
import { ConfirmDialog } from "../../components/ui/overlays";
import { settingsDraft, useSettingsDraft } from "../../lib/settingsDraft";
import { keys } from "../../api/queryKeys";
import { RETENTION_SECTION, retentionProposal, useRetention } from "../../lib/retention";
import { NoticeList, RetentionPanel } from "./RetentionPanel";
import { AboutPanel } from "./AboutPanel";
import { NotificationChannelsPanel } from "./NotificationChannelsPanel";
import { MarketplacePanel, MARKETPLACE_SECTION } from "./MarketplacePanel";
import { AiAddressRow, AiModelPicker, AiTestBar } from "./AiPanel";
import {
  AI_KEYS,
  AI_SECTION,
  aiCandidate,
  aiCheckOnSave,
  aiOutcomeKey,
  aiTestable,
  changeProvider,
  useAiModels,
  useAiProviders,
  type AiCheckOutcome,
} from "../../lib/aiSettings";

/** Not a section of the catalog: a read-only view of the instance, after the editable ones. */
const ABOUT_SECTION = "About this instance";

/**
 * Not a catalog section either: channels are records with their own pages, not key/value
 * settings. Listed with the sections all the same, because they are instance-wide configuration
 * and this is where an administrator looks for it.
 */
const CHANNELS_SECTION = "Notification channels";

/**
 * Sections, in the order the backend catalog lists them, with channels placed after the mail
 * server every Email channel sends through, and About last.
 */
const sectionsOf = (rows: SettingRow[], withChannels: boolean): string[] => {
  const sections = [...new Set(rows.map((r) => r.section))];
  if (withChannels) {
    const after = sections.indexOf("Mail server");
    sections.splice(after === -1 ? sections.length : after + 1, 0, CHANNELS_SECTION);
  }
  return [...sections, ABOUT_SECTION];
};

/**
 * What the server would refuse, said at the field before the retention dialog describes what it
 * would do. Mirrors SettingsCatalog.
 */
const settingProblem = (key: string, value: string | null | undefined): string | undefined => {
  if (value == null) return undefined;
  if (key === "Bitween.ExchangeRetentionDays" && !/^\d+$/.test(value.trim()))
    return "A whole number of days, 0 or more. 0 keeps them for ever.";
  if (key === "Bitween.DocumentPrefix") {
    const prefix = value.trim().replace(/^\/+|\/+$/g, "");
    const folders = prefix.split("/");
    if (!prefix) return "The prefix can't be empty.";
    if (prefix.length > 150) return "Keep the prefix under 150 characters.";
    if (folders.some((f) => !/^[A-Za-z0-9._-]+$/.test(f) || /^\.+$/.test(f)))
      return "Folder names of letters, digits, dots, dashes and underscores, separated by slashes.";
  }
  return undefined;
};

const sectionOf = (rows: SettingRow[], key: string) => rows.find((r) => r.key === key)?.section;

/**
 * The one section with a reset-the-lot button, and deliberately the only one.
 * Everything here is cosmetic and re-enterable from what you can see on screen;
 * other sections hold values the database is the sole home for - the Rebex
 * license key, the MSAL client ids - where one click is far too little standing
 * between an administrator and config nobody can reconstruct. Per-row "Reset to
 * default" still covers those, one considered decision at a time.
 */
const BRAND_SECTION = "Brand & theme";

const formatDefault = (row: SettingRow): string => {
  if (row.kind === "boolean") return row.defaultValue === "true" ? "On" : "Off";
  return row.defaultValue.trim() ? row.defaultValue : "(empty)";
};

const formatValue = (row: SettingRow, value: string): string => {
  if (!value.trim()) return "Not set";
  return row.kind === "boolean" ? (value === "true" ? "On" : "Off") : value;
};

/**
 * A setting this instance was started with. Read once at startup, so there's nothing to change
 * here - the row exists so an administrator can see what the instance is actually running on
 * without shelling into it. A `presence` row's value never leaves the server.
 */
function EnvironmentSettingRow({ row }: { row: SettingRow }) {
  return (
    <div className="grid grid-cols-1 gap-x-5 gap-y-1.5 py-3 first:pt-0 last:pb-0 sm:grid-cols-[17rem_1fr_auto] sm:items-start">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium text-ink-800">{row.label}</span>
          <Badge>Environment</Badge>
        </div>
        <p className="mt-0.5 text-[13px] text-ink-500">{row.description}</p>
      </div>

      <div className="min-w-0 sm:pt-0.5">
        {row.access === "presence" ? (
          <Badge tone={row.hasValue ? "ok" : "neutral"}>{row.hasValue ? "Set" : "Not set"}</Badge>
        ) : (
          <span
            className={`font-mono text-sm break-all ${row.value?.trim() ? "text-ink-700" : "text-ink-500"}`}
          >
            {formatValue(row, row.value ?? "")}
          </span>
        )}
      </div>

      <div />
    </div>
  );
}

function SettingRowEditor({
  row,
  staged,
  canEdit,
  aiModels,
  onStage,
}: {
  row: SettingRow;
  /** undefined = untouched; null = reset-to-default pending; string = new value pending. */
  staged: string | null | undefined;
  canEdit: boolean;
  /** For the AI model row: what the provider lists, to pick from. */
  aiModels?: ReturnType<typeof useAiModels>;
  /** Stages a change in place of staging this row alone - for a row whose change empties others. */
  onStage?: (value: string | null) => void;
}) {
  const effective = staged !== undefined ? (staged ?? row.defaultValue) : (row.value ?? row.defaultValue);
  const [draft, setDraft] = useState(effective);
  const [replacing, setReplacing] = useState(false);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(effective);
      if (staged === undefined) setReplacing(false);
    }
  }, [effective, focused, staged]);

  const stage = (value: string | null) => (onStage ? onStage(value) : settingsDraft.stage(row, value));

  const commitIfChanged = (value: string) => {
    setFocused(false);
    if (value !== effective) stage(value);
  };

  const problem = settingProblem(row.key, staged);

  // Shows as overridden: a pending value, or (untouched and) a stored value that isn't the default.
  const showsOverridden = staged !== undefined ? staged !== null : row.overridden;
  // A secret's value never reaches the browser, so "there is one" is all we can show.
  const masked = row.secret && row.hasValue && staged === undefined && !replacing;
  // `editable: false` means a secret with no encryption key configured on this instance.
  const disabled = !canEdit || !row.editable;

  return (
    <div className="grid grid-cols-1 gap-x-5 gap-y-1.5 py-3 first:pt-0 last:pb-0 sm:grid-cols-[17rem_1fr_auto] sm:items-start">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-medium text-ink-800">{row.label}</span>
          {row.secret && <Badge>Secret</Badge>}
          {staged !== undefined && <Badge tone="crimson">Unsaved</Badge>}
        </div>
        <p className="mt-0.5 text-[13px] text-ink-500">{row.description}</p>
      </div>

      <div className="min-w-0">
        {row.kind === "boolean" ? (
          <Checkbox
            label={effective === "true" ? "On" : "Off"}
            checked={effective === "true"}
            disabled={disabled}
            onChange={(e) => stage(e.target.checked ? "true" : "false")}
          />
        ) : row.kind === "color" ? (
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label={`${row.label} picker`}
              value={/^#[0-9a-fA-F]{6}$/.test(draft) ? draft : effective}
              disabled={disabled}
              onChange={(e) => {
                setDraft(e.target.value);
                stage(e.target.value);
              }}
              className="h-9.5 w-12 shrink-0 cursor-pointer rounded-lg border border-ink-200 bg-white p-1 disabled:cursor-not-allowed"
            />
            <TextInput
              type="text"
              aria-label={row.label}
              value={draft}
              disabled={disabled}
              onFocus={() => setFocused(true)}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={(e) => {
                if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) {
                  commitIfChanged(e.target.value);
                } else {
                  setFocused(false);
                  setDraft(effective);
                }
              }}
              className="max-w-40 font-mono uppercase"
            />
          </div>
        ) : row.key === AI_KEYS.model && aiModels ? (
          <AiModelPicker row={row} value={effective} disabled={disabled} models={aiModels} onChange={stage} />
        ) : row.choices ? (
          <Select
            aria-label={row.label}
            value={effective}
            disabled={disabled}
            onChange={(e) => stage(e.target.value)}
            options={row.choices.map((c) => ({ value: c, label: c }))}
            className="max-w-60"
          />
        ) : masked ? (
          <div className="flex h-9.5 items-center justify-between rounded-lg border border-ink-200 bg-ink-50 px-3">
            <span className="font-mono text-sm tracking-widest text-ink-500">••••••••</span>
            {!disabled && (
              <button
                type="button"
                onClick={() => {
                  setReplacing(true);
                  setDraft("");
                }}
                className="text-[13px] font-medium link"
              >
                Replace
              </button>
            )}
          </div>
        ) : (
          <TextInput
            aria-label={row.label}
            aria-invalid={!!problem}
            value={draft}
            disabled={disabled}
            placeholder={row.defaultValue}
            type={row.kind === "number" ? "number" : "text"}
            onFocus={() => setFocused(true)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={(e) => {
              if (row.kind === "number" && e.target.value.trim() !== "" && Number.isNaN(Number(e.target.value))) {
                setFocused(false);
                setDraft(effective);
                return;
              }
              commitIfChanged(e.target.value.trim());
            }}
          />
        )}

        {problem && (
          <ProblemText className="mt-1">{problem}</ProblemText>
        )}

        {!row.editable ? (
          <p className="mt-1 text-xs text-warn-700">
            Stored secrets need <span className="font-mono">Bitween:SettingsEncryptionKey</span> configured on this
            instance. Until then this value comes from configuration and can't be changed here.
          </p>
        ) : (
          !row.secret &&
          !showsOverridden && (
            <p className="mt-1 text-xs text-ink-500">
              Default: <span className="font-mono">{formatDefault(row)}</span>
            </p>
          )
        )}
      </div>

      <div className="sm:pt-1.5">
        {showsOverridden && canEdit && row.editable && (
          <button
            type="button"
            onClick={() => stage(null)}
            className="text-[13px] font-medium whitespace-nowrap link"
          >
            Reset to default
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Edits stage into a draft (never saved on the spot). The draft previews
 * live across the whole app - leave this page and look around; the shell's
 * banner brings you back. Save writes everything; Discard reverts it all.
 */
export function SettingsPage() {
  const canView = useSessionCan("settings.view");
  const canEdit = useSessionCan("settings.edit");
  const canViewChannels = useSessionCan("notifiers.view");
  const queryClient = useQueryClient();
  // Opened for the notification channels alone, by a role without Settings: nothing else to load.
  const { data: settingRows, isLoading } = useQuery({
    queryKey: keys.settings.list,
    queryFn: () => api.listSettings(),
    enabled: canView,
  });
  const rows = canView ? settingRows : [];
  const draft = useSettingsDraft();
  const [confirmingRetention, setConfirmingRetention] = useState(false);
  const [aiFailedOnSave, setAiFailedOnSave] = useState<string | null>(null);
  const [aiOutcome, setAiOutcome] = useState<AiCheckOutcome | null>(null);

  const [searchParams] = useSearchParams();
  const sections = canView ? sectionsOf(rows ?? [], canViewChannels) : [CHANNELS_SECTION];
  const fromUrl = searchParams.get("section");
  const section = fromUrl && sections.includes(fromUrl) ? fromUrl : sections[0];
  // Deleting exchanges, or changing where files go and so how long they last, is said out loud
  // before it's saved - the same preview the panel shows, now as the thing being confirmed.
  const retention = useRetention(
    rows ?? [],
    draft,
    section === RETENTION_SECTION || retentionProposal(rows ?? [], draft) !== null,
  );
  // Real links, so a section is a URL an administrator can paste into a ticket.
  // Replacing rather than pushing: switching section isn't a step you want Back to undo.
  const searchFor = (s: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("section", s);
    return `?${next.toString()}`;
  };

  const saveAll = useMutation({
    mutationFn: async () => {
      // In the page's order: an address goes before the login typed for it, which saving the address
      // would otherwise empty again.
      const order = (rows ?? []).map((r) => r.key);
      const changed = Object.entries(settingsDraft.get()).sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
      for (const [key, value] of changed) {
        await api.updateSetting(key, value);
      }
    },
    onSuccess: () => {
      settingsDraft.discardAll();
      void queryClient.invalidateQueries({ queryKey: keys.settings.all });
      // Branding everywhere reads the memoised config payload, so it has to be re-fetched
      // for a saved brand change to stick once the draft preview is dropped.
      resetAppConfig();
      void queryClient.invalidateQueries({ queryKey: keys.appConfig });
    },
  });

  // A refused save's message goes with the changes it was about, not onto the next one.
  const refusedAndDiscarded = saveAll.isError && Object.keys(draft).length === 0;
  const forgetSave = saveAll.reset;
  useEffect(() => {
    if (refusedAndDiscarded) forgetSave();
  }, [refusedAndDiscarded, forgetSave]);

  const aiProviders = useAiProviders(section === AI_SECTION && canView);
  const aiModels = useAiModels(rows ?? [], draft, section === AI_SECTION && canEdit, aiProviders.data);
  // Remembers the outcome against the settings tested, so the bar only shows it while they're the ones on screen.
  const aiCheck = useMutation({
    mutationFn: ({ candidate }: { candidate: AiCandidate; key: string }) => api.checkAi(candidate),
    onSuccess: (result, { key }) => setAiOutcome({ for: key, result }),
    onError: (error, { key }) => setAiOutcome({ for: key, error: error.message }),
  });

  if (canView && isLoading) return <LoadingBlock label="Loading settings…" />;
  if (!rows) return null;

  const dirtyCount = Object.keys(draft).length;
  const sectionRows = rows.filter((r) => r.section === section);

  // Rows a section-wide reset would actually change: a stored value that differs from the
  // product default, or an edit staged this session. Rows already staged for reset are
  // excluded, so the button stops offering itself once there is nothing left to do.
  const resettable =
    section === BRAND_SECTION && canEdit
      ? sectionRows.filter(
          (r) =>
            r.access === "editable" &&
            r.editable &&
            (r.key in draft ? draft[r.key] !== null : r.overridden),
        )
      : [];

  return (
    <div className={dirtyCount > 0 ? "pb-20" : ""}>
      <PageHeader
        title="Settings"
        description={
          canView
            ? "Instance-wide configuration. Changes preview live across the app - walk around and look, then save (or discard) here. Rows marked Environment are fixed by how this instance was started."
            : "Where notifications and retry alerts are sent. The rest of Settings is for administrators."
        }
      />

      {/* A left column, not a row of pill tabs: eight sections wrap to a second row on a
          narrow window, and a wrapped tab row is precisely where you lose track of which
          one you're in. House pattern for anything that wanted tabs. On a phone it stacks
          above the rows - settings is a desk job, and a list that never wraps beats one
          that sometimes does. */}
      <div className="grid grid-cols-1 gap-x-6 gap-y-3 lg:grid-cols-[13.5rem_minmax(0,48rem)] lg:items-start">
        <nav aria-label="Settings sections" className="lg:sticky lg:top-4">
          <ul className="space-y-0.5">
            {sections.map((s) => {
              const active = s === section;
              const hasUnsaved = rows.some((r) => r.section === s && r.key in draft);
              // Standing count of rows this instance has moved off the product default -
              // the answer to "what has been done to this instance", visible without
              // opening all eight sections.
              const customized = rows.filter((r) => r.section === s && r.overridden).length;
              return (
                <li key={s}>
                  <Link
                    to={searchFor(s)}
                    replace
                    aria-current={active ? "true" : undefined}
                    className={`relative flex items-center justify-between gap-2 rounded-lg py-1.5 pr-2.5 pl-3 text-sm transition-colors ${
                      active
                        ? "bg-ink-100 font-medium text-ink-900"
                        : "text-ink-600 hover:bg-ink-50 hover:text-ink-900"
                    }`}
                  >
                    {active && (
                      <span
                        className="absolute inset-y-1 left-0 w-1 rounded-r-full bg-crimson-600"
                        aria-hidden
                      />
                    )}
                    <span className="truncate">{s}</span>
                    {hasUnsaved ? (
                      <span
                        className="size-1.5 shrink-0 rounded-full bg-crimson-600"
                        title="Unsaved changes"
                        aria-hidden
                      />
                    ) : (
                      customized > 0 && (
                        <span
                          className="shrink-0 text-[11px] tabular-nums text-ink-500"
                          title={`${customized} changed from the default`}
                        >
                          {customized}
                        </span>
                      )
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="rounded-xl border border-ink-200 bg-white p-5">
          {/* The active pill used to be what named the panel; with the nav off to the
              side the panel has to name itself. */}
          <div className="mb-4 border-b border-ink-100 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-ink-900">{section}</h2>
              {/* Stages a reset per row rather than writing: the draft previews the stock
                  branding across the whole app, and Discard puts it all back untouched. */}
              {section !== CHANNELS_SECTION && resettable.length > 0 && (
                <Button size="sm" onClick={() => resettable.forEach((r) => settingsDraft.stage(r, null))}>
                  <RotateCcw className="size-3.5" aria-hidden />
                  Reset all to default
                </Button>
              )}
            </div>
            {resettable.length > 0 && (
              <p className="mt-1.5 text-[13px] text-ink-500">
                {resettable.length} of these {resettable.length === 1 ? "is" : "are"} customized.
                Resetting stages the change like any other - nothing is written until you save.
              </p>
            )}
          </div>
          {section === RETENTION_SECTION && <RetentionPanel rows={rows} draft={draft} />}
          {section === ABOUT_SECTION && <AboutPanel />}
          {section === MARKETPLACE_SECTION && <MarketplacePanel rows={rows} canEdit={canEdit} />}
          {section === AI_SECTION && (
            <AiTestBar
              candidate={aiCandidate(rows, draft)}
              outcomeKey={aiOutcomeKey(rows, draft)}
              outcome={aiOutcome}
              busy={aiCheck.isPending}
              canEdit={canEdit}
              onTest={() => {
                const key = aiOutcomeKey(rows, draft);
                // Without a key there's nothing to call - and the saved one may be the one being cleared.
                const candidate = aiTestable(rows, draft, aiProviders.data);
                if (candidate) aiCheck.mutate({ candidate, key });
                else setAiOutcome({ for: key, error: "Set the API key first." });
              }}
            />
          )}
          {section === CHANNELS_SECTION ? (
            <NotificationChannelsPanel />
          ) : (
            <div className="divide-y divide-ink-100">
              {sectionRows.map((row) =>
                row.key === AI_KEYS.baseUrl && aiModels.provider ? (
                  <AiAddressRow
                    key={row.key}
                    row={row}
                    staged={draft[row.key]}
                    provider={aiModels.provider}
                    canEdit={canEdit}
                  />
                ) : row.access === "editable" ? (
                  <SettingRowEditor
                    key={row.key}
                    row={row}
                    staged={draft[row.key]}
                    canEdit={canEdit}
                    aiModels={row.key === AI_KEYS.model ? aiModels : undefined}
                    onStage={
                      row.key === AI_KEYS.provider ? (v) => changeProvider(rows, v ?? row.defaultValue) : undefined
                    }
                  />
                ) : (
                  <EnvironmentSettingRow key={row.key} row={row} />
                ),
              )}
            </div>
          )}
        </div>
      </div>

      {/* Not per section: a setting has no page of its own, so the one useful question is
          "who changed anything here", and that is the whole table rather than a slice of it. */}
      {canView && (
        <div className="mt-5">
          {/* Each line names its setting as the form above labels it; a key the catalog no longer
              lists (a retired setting) still shows, as its key. */}
          <HistoryCard
            entityName="Setting"
            description="Recent changes to instance settings."
            subjectOf={(e) => rows?.find((r) => r.key === e.entityKey)?.label ?? e.entityKey}
          />
        </div>
      )}

      {dirtyCount > 0 && (
        <UnsavedBar
          busy={saveAll.isPending || aiCheck.isPending}
          error={saveAll.error?.message}
          blocked={Object.entries(draft)
            .map(([key, value]) => {
              const problem = settingProblem(key, value);
              return problem && `${rows.find((r) => r.key === key)?.label ?? key}: ${problem}`;
            })
            .find(Boolean)}
          onSave={async () => {
            // Changed AI settings are tried first, so a wrong key or model is caught while it's on screen -
            // and tried again if they changed while the call ran, so what's saved is what was tested.
            // Whether a provider needs a key decides the check, so the list is loaded even when the AI section isn't open.
            let providers = aiProviders.data;
            if (!providers && Object.values(AI_KEYS).some((key) => key in settingsDraft.get())) {
              try {
                providers = await queryClient.fetchQuery({ queryKey: keys.settings.aiProviders, queryFn: () => api.listAiProviders() });
              } catch (e) {
                setAiFailedOnSave(e instanceof Error ? e.message : "The AI providers couldn't be loaded.");
                return;
              }
            }
            for (;;) {
              const current = settingsDraft.get();
              const candidate = aiCheckOnSave(rows, current, providers);
              if (!candidate) break;
              const key = aiOutcomeKey(rows, current);
              try {
                await aiCheck.mutateAsync({ candidate, key });
              } catch (e) {
                setAiFailedOnSave(e instanceof Error ? e.message : "The test call failed.");
                return;
              }
              if (aiOutcomeKey(rows, settingsDraft.get()) === key) break;
            }
            if (retentionProposal(rows, settingsDraft.get()) !== null) setConfirmingRetention(true);
            else saveAll.mutate();
          }}
          onDiscard={() => settingsDraft.discardAll()}
        />
      )}

      {aiFailedOnSave !== null && (
        <ConfirmDialog
          title="Save AI settings that failed the test?"
          body={
            <div className="space-y-3">
              <p>The test call failed:</p>
              <ProblemText>{aiFailedOnSave}</ProblemText>
            </div>
          }
          confirmLabel="Save anyway"
          onConfirm={async () => {
            if (retentionProposal(rows, draft) !== null) setConfirmingRetention(true);
            else await saveAll.mutateAsync();
          }}
          onClose={() => setAiFailedOnSave(null)}
        />
      )}

      {confirmingRetention && (
        <ConfirmDialog
          title="Save the retention changes?"
          body={
            <div className="space-y-3">
              <p>This is what the new settings will do once they're saved:</p>
              {retention.error ? (
                <ProblemText>Couldn't work out what they'd do: {retention.error.message}</ProblemText>
              ) : retention.previewing && retention.status && !retention.loading ? (
                <NoticeList notices={retention.status.notices} />
              ) : (
                <p className="text-ink-500">Working out what they'd do…</p>
              )}
              {dirtyCount > Object.keys(draft).filter((k) => sectionOf(rows, k) === RETENTION_SECTION).length && (
                <p className="text-ink-500">Your other unsaved settings are saved with them.</p>
              )}
            </div>
          }
          confirmLabel="Save changes"
          // Not on what an earlier preview said: the notices above must be the ones for these settings.
          confirmDisabled={retention.loading}
          onConfirm={async () => {
            await saveAll.mutateAsync();
          }}
          onClose={() => setConfirmingRetention(false)}
        />
      )}
    </div>
  );
}
