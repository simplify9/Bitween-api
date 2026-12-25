import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiRequestError } from "../../api";
import { keys } from "../../api/queryKeys";
import { useRules, useRulesDispatch } from "../../lib/nativeMapper/rulesEditorHooks";
import type { RulesEditorState } from "../../lib/nativeMapper/rulesReducer";
import { loadMapping, saveMapping, toWire } from "../../lib/nativeMapper/serialize";
import { NATIVE_MAPPER_ID } from "../../lib/nativeMapper/types";
import type { SourceDocument } from "../config/sourceValues";
import { useMapperEditorServices } from "./editorServices";

/**
 * Where the editor reads its mapping from and writes it back to.
 *
 * `subscription` is the editor's original home: a saved record, read by id and written
 * with its own request. `draft` is a subscription that does not exist yet - the create
 * pages hold it in memory, so there is no id to read and nothing to PATCH.
 *
 * Only these two hooks ever knew about the id. Everything else in the editor - the
 * rules, the samples, the preview - already worked on values alone, and the preview
 * endpoint is stateless (rules + sample + partner), so a mapping can be built and
 * checked against real output before anything is saved.
 */
export type MappingTarget =
  | { kind: "subscription"; subscriptionId: number }
  | {
      kind: "draft";
      /** What the draft's mapper slot is set to, for the "this would replace" question. */
      mapperId: string | null;
      mapperProperties: Record<string, string>;
      /** Whose values the preview substitutes; the create pages know it before saving. */
      partnerId: number | null;
      /** What the delivered document offers, when the draft is a response subscription. */
      sourceValues?: SourceDocument | null;
      /**
       * Hands the rules back to the page holding the draft. A page that saves them somewhere
       * returns the save, and the editor shows it as saved only once that has worked.
       */
      onSave: (mapperProperties: Record<string, string>) => void | Promise<void>;
    };

/** Loads the target's rules into the editor, and clears them when the target changes. */
export function useMappingLoader(target: MappingTarget) {
  const dispatch = useRulesDispatch();
  const { rules, sourceSample, targetSample, dirty } = useRules();
  const subscriptionId = target.kind === "subscription" ? target.subscriptionId : 0;
  const { data } = useQuery({
    queryKey: keys.subscriptions.detail(subscriptionId),
    queryFn: () => api.getSubscription(subscriptionId),
    enabled: Boolean(subscriptionId),
  });

  // Whose rules are in the editor. The subscription is read again after every save, and whenever
  // something else refreshes it. Loading it again each time threw away what had been typed since,
  // the undo history and the partner picked for the preview, so it is loaded again only when it
  // holds other rules than the editor and nothing here is unsaved.
  const loadedFor = useRef<number | null>(null);
  const keep = (stored: Record<string, string>) => {
    if (dirty) return true;
    const theirs = loadMapping(stored);
    const written = JSON.stringify(saveMapping(theirs.rules, theirs.sourceSample, theirs.targetSample));
    // Nothing stored yet: the type's own format, set below, isn't a difference.
    const mine = stored.MappingRules ? rules : { ...rules, sourceFormat: theirs.rules.sourceFormat };
    return !theirs.error && written === JSON.stringify(saveMapping(mine, sourceSample, targetSample));
  };

  useEffect(() => {
    if (!data || !subscriptionId || data.id !== subscriptionId) return;
    if (loadedFor.current === subscriptionId && keep(data.mapperProperties)) return;
    loadedFor.current = subscriptionId;
    const loaded = loadMapping(data.mapperProperties);
    dispatch({
      type: "LOAD",
      rules: loaded.rules,
      sourceSample: loaded.sourceSample,
      targetSample: loaded.targetSample,
      error: loaded.error,
    });
    // Asked only when the stored rules arrive, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, subscriptionId, dispatch]);

  // A first mapping reads what its information type holds; JSON to start with otherwise.
  const unmapped = data?.id === subscriptionId && !data.mapperProperties.MappingRules;
  const { data: type } = useQuery({
    queryKey: keys.informationTypes.detail(data?.informationTypeId),
    queryFn: () => api.getInformationType(data!.informationTypeId),
    enabled: unmapped,
  });
  const reads = unmapped ? ({ Xml: "xml", Csv: "csv" } as const)[type?.format as "Xml" | "Csv"] : undefined;
  useEffect(() => {
    if (reads && !dirty && rules.sourceFormat === "json")
      dispatch({ type: "LOAD", rules: { ...rules, sourceFormat: reads }, sourceSample, targetSample });
    // Once, when the type is known: after that the format is the editor's to change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reads, dispatch]);

  // A draft has its rules already - nothing to wait for. Loaded once rather than on
  // every render: the page builds `mapperProperties` inline, so it is a new object each
  // time, and re-dispatching LOAD would throw away everything typed since.
  const draftProperties = target.kind === "draft" ? target.mapperProperties : null;
  const draftLoaded = useRef(false);
  useEffect(() => {
    if (draftProperties === null || draftLoaded.current) return;
    draftLoaded.current = true;
    const loaded = loadMapping(draftProperties);
    dispatch({
      type: "LOAD",
      rules: loaded.rules,
      sourceSample: loaded.sourceSample,
      targetSample: loaded.targetSample,
      error: loaded.error,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftProperties === null, dispatch]);

  if (target.kind === "draft") return { partnerId: target.partnerId, subscription: null };
  return { partnerId: data?.partnerId ?? null, subscription: data ?? null };
}

const PREVIEW_DEBOUNCE_MS = 500;

/**
 * Keeps the preview in step with the rules.
 *
 * Posts the rules and the sample and shows what comes back, which is the same
 * read/map/write the exchange pipeline runs. Nothing is generated here and nothing
 * is evaluated in the browser, so what the editor shows is what a partner receives.
 */
/** @param enabled False for a role the server won't preview for: nothing is sent. */
export function useMappingPreview(partnerId: number | null, enabled = true) {
  const { previewMappingRules } = useMapperEditorServices();
  const { rules, sourceSample } = useRules();
  const dispatch = useRulesDispatch();
  const [isPreviewing, setPreviewing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runId = useRef(0);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!enabled) return;

    if (!sourceSample.trim()) {
      // Bumped so a request already on its way is retired: without this, clearing the
      // sample cleared the preview and then the older response put a document back.
      runId.current++;
      dispatch({ type: "PREVIEW_RESULT", output: null, ruleErrors: {}, error: null });
      return;
    }

    timer.current = setTimeout(async () => {
      const run = ++runId.current;
      setPreviewing(true);
      try {
        const result = await previewMappingRules({
          mappingRules: JSON.stringify(toWire(rules)),
          sourceDocument: sourceSample,
          partnerId,
        });

        // A slower earlier request must not overwrite a newer result.
        if (run !== runId.current) return;

        dispatch({
          type: "PREVIEW_RESULT",
          output: result.outputDocument,
          ruleErrors: Object.fromEntries(result.ruleErrors.map((e) => [e.target, e.reason])),
          error: result.error,
        });
      } catch (e) {
        if (run !== runId.current) return;
        dispatch({
          type: "PREVIEW_RESULT",
          output: null,
          ruleErrors: {},
          error:
            e instanceof ApiRequestError
              ? `The server could not work out the preview: ${e.message}`
              : "Could not reach the server to work out the preview.",
        });
      } finally {
        if (run === runId.current) setPreviewing(false);
      }
    }, PREVIEW_DEBOUNCE_MS);

    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [rules, sourceSample, partnerId, dispatch, previewMappingRules, enabled]);

  return { isPreviewing };
}

type SentMapping = Pick<RulesEditorState, "rules" | "sourceSample" | "targetSample">;

/** Saves the rules onto the target, pointing it at this mapper. */
export function useMappingSave(target: MappingTarget) {
  const { rules, sourceSample, targetSample } = useRules();
  const dispatch = useRulesDispatch();
  const queryClient = useQueryClient();
  const [justSaved, setJustSaved] = useState(false);
  const [draftSaving, setDraftSaving] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const subscriptionId = target.kind === "subscription" ? target.subscriptionId : 0;

  // Cached - the loader asked for this already.
  const { data } = useQuery({
    queryKey: keys.subscriptions.detail(subscriptionId),
    queryFn: () => api.getSubscription(subscriptionId),
    enabled: Boolean(subscriptionId),
  });

  // Saving switches the subscription to this mapper as well as storing the rules, so a
  // mapping built in the other editor is replaced rather than kept alongside. Worth
  // asking first: a template someone wrote by hand exists nowhere else once it is gone,
  // and reaching this editor no longer requires having saved the switch deliberately.
  //
  // A draft is asked the same question about the same thing - its own mapper slot, which
  // a create page can point at the old mapper before opening this one.
  const current =
    target.kind === "draft"
      ? { mapperId: target.mapperId, mapperProperties: target.mapperProperties }
      : { mapperId: data?.mapperId, mapperProperties: data?.mapperProperties };
  const replacing =
    current.mapperId &&
    current.mapperId !== NATIVE_MAPPER_ID &&
    Object.keys(current.mapperProperties ?? {}).length > 0
      ? current.mapperId
      : null;

  const mutation = useMutation({
    mutationFn: (sent: SentMapping) =>
      api.updateSubscription(subscriptionId, {
        mapperId: NATIVE_MAPPER_ID,
        mapperProperties: saveMapping(sent.rules, sent.sourceSample, sent.targetSample),
      }),
    onSuccess: (_, sent) => {
      dispatch({ type: "SAVED", ...sent });
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2000);
      return queryClient.invalidateQueries({
        queryKey: keys.subscriptions.detail(subscriptionId),
      });
    },
  });

  // A draft has nowhere to PATCH: the rules go back to the page holding it, and are
  // written when that page creates the subscription. Nothing can fail here, which is why
  // there is no error to show and no request to be pending.
  const onSaveDraft = target.kind === "draft" ? target.onSave : null;
  // A failure leaves the rules unsaved, with the reason shown, so closing still asks first.
  const saveDraft = useCallback(async () => {
    setDraftSaving(true);
    setDraftError(null);
    try {
      await onSaveDraft?.(saveMapping(rules, sourceSample, targetSample));
    } catch (e) {
      setDraftError(e instanceof Error ? e.message : "The mapping couldn't be saved.");
      return;
    } finally {
      setDraftSaving(false);
    }
    dispatch({ type: "SAVED", rules, sourceSample, targetSample });
    setJustSaved(true);
    setTimeout(() => setJustSaved(false), 2000);
  }, [onSaveDraft, rules, sourceSample, targetSample, dispatch]);

  // Resolves either way. The failure is shown from `saveError`, so a rejection here
  // would only ever become an unhandled one - every caller fires this and moves on.
  const saveSubscription = useCallback(
    () => mutation.mutateAsync({ rules, sourceSample, targetSample }).then(
      () => undefined,
      () => undefined,
    ),
    [mutation, rules, sourceSample, targetSample],
  );

  return {
    save: onSaveDraft ? saveDraft : saveSubscription,
    isSaving: onSaveDraft ? draftSaving : mutation.isPending,
    justSaved,
    saveError: onSaveDraft ? draftError : mutation.error ? (mutation.error as Error).message : null,
    /** The other mapper whose stored mapping this save would replace, if any. */
    replacing,
  };
}

/**
 * Undo, redo and save from the keyboard.
 *
 * Kept from the old editor, which had them and which people are used to. The one
 * difference is deliberate: inside a text box, Ctrl+Z is left to the browser so it
 * undoes what was typed rather than the last change to the mapping. The old editor
 * took it in both cases, so a mistyped field name could only be fixed by undoing a
 * rule change somewhere else entirely.
 */
export function useMappingShortcuts(save: () => void) {
  const dispatch = useRulesDispatch();

  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      const key = e.key.toLowerCase();

      if (key === "s") {
        e.preventDefault();
        save();
        return;
      }

      const typing = (e.target as HTMLElement | null)?.closest("input, textarea");
      if (typing) return;

      if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: "UNDO" });
      }
      if (key === "y" || (key === "z" && e.shiftKey)) {
        e.preventDefault();
        dispatch({ type: "REDO" });
      }
    };

    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [dispatch, save]);
}
