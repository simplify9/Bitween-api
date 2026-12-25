import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { api, ApiRequestError } from "../../api";
import { PageHeader } from "../../components/layout/PageHeader";
import { FormatButton } from "../../components/ui/FormatButton";
import { Button, FormError, ProblemText } from "../../components/ui/basics";
import { Field } from "../../components/ui/forms";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { useSubscriptionsCache } from "../../components/config/lookups";
import { payloadProblem } from "../../lib/payloadCheck";
import { useLeaveGuard } from "../../lib/useLeaveGuard";
import { useInformationTypeChoices } from "./useNames";

/**
 * Manually inject a payload - useful for testing a pipeline without waiting
 * for real traffic. Addressed either at one subscription, or at an
 * information type (every matching subscription picks it up).
 */
export function ExchangeNewPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const target = searchParams.get("target") === "informationType" ? "informationType" : "subscription";
  const setTarget = (t: "subscription" | "informationType") => {
    const next = new URLSearchParams(searchParams);
    next.set("target", t);
    setSearchParams(next, { replace: true });
  };
  const [subscriptionId, setSubscriptionId] = useState("");
  const [informationTypeId, setInformationTypeId] = useState("");
  const [data, setData] = useState("");
  const [error, setError] = useState<string | null>(null);

  const subscriptions = useSubscriptionsCache().data ?? [];
  const infoTypes = useInformationTypeChoices() ?? [];

  // The format the payload has to be in: the information type's, picked directly or behind the
  // subscription chosen.
  const expectedTypeId =
    target === "informationType"
      ? Number(informationTypeId) || null
      : (subscriptions.find((s) => String(s.id) === subscriptionId)?.informationTypeId ?? null);
  const expectedFormat = infoTypes.find((t) => t.id === expectedTypeId)?.format ?? null;
  const problem = payloadProblem(data, expectedFormat);
  const { leave, dialog: leaveDialog } = useLeaveGuard(!!data.trim());

  const create = useMutation({
    mutationFn: () =>
      api.createExchange({
        target,
        subscriptionId: subscriptionId ? Number(subscriptionId) : undefined,
        informationTypeId: informationTypeId ? Number(informationTypeId) : undefined,
        data,
      }),
    // To what came in, opened, with every exchange it led to under it.
    onSuccess: ({ arrivalId }) =>
      leave(() => navigate(`/exchanges?group=arrival&arrivalId=${encodeURIComponent(arrivalId)}`, { replace: true })),
    onError: (e) => {
      // About what was sent, and shown whatever was typed while it was on its way.
      setComplainedAbout(latest.current);
      setError(e instanceof ApiRequestError ? e.message : "It could not be sent in.");
    },
  });

  // What "Pick the..." asked for has been given, or the form changed under a refusal.
  const [complainedAbout, setComplainedAbout] = useState("");
  const form = JSON.stringify([target, subscriptionId, informationTypeId, data]);
  const latest = useRef(form);
  useEffect(() => {
    latest.current = form;
  }, [form]);
  if (error && complainedAbout !== form) setError(null);

  const submit = () => {
    setComplainedAbout(form);
    setError(null);
    if (target === "subscription" && !subscriptionId) return setError("Pick the subscription to run.");
    if (target === "informationType" && !informationTypeId)
      return setError("Pick the information type to send.");
    if (!data.trim()) return setError("Paste the document to send in.");
    if (problem) return setError(problem);
    create.mutate();
  };

  return (
    <div className="mx-auto max-w-2xl">
      {leaveDialog}
      <PageHeader
        title="Send in"
        description="Send a document into Bitween by hand. It arrives like real traffic: routed, delivered, and listed on Exchanges as one arrival."
      />

      <div className="space-y-5 rounded-xl border border-ink-200 bg-white p-5">
        <div className="flex gap-2">
          {(
            [
              { id: "subscription", label: "Send to a subscription" },
              { id: "informationType", label: "Send as an information type" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTarget(t.id)}
              aria-pressed={target === t.id}
              className={`rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors ${
                target === t.id
                  ? "bg-ink-900 text-white"
                  : "border border-ink-200 bg-white text-ink-600 hover:border-ink-300 hover:bg-ink-50"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {target === "subscription" ? (
          <Field
            label="Subscription"
            hint="The pipeline that will process this payload."
          >
            <SearchSelect
              aria-label="Subscription"
              value={subscriptionId}
              onChange={setSubscriptionId}
              placeholder="Pick a subscription…"
              options={subscriptions
                .map((i) => ({ value: String(i.id), label: i.name }))
                .sort((a, b) => a.label.localeCompare(b.label))}
            />
          </Field>
        ) : (
          <Field
            label="Information type"
            hint="Every subscription listening for this type picks the payload up."
          >
            <SearchSelect
              aria-label="Information type"
              value={informationTypeId}
              onChange={setInformationTypeId}
              placeholder="Pick an information type…"
              options={infoTypes.map((t) => ({ value: String(t.id), label: t.name, code: t.code }))}
            />
          </Field>
        )}

        <Field
          label="Payload"
          htmlFor="exchange-payload"
          hint={
            expectedFormat === "Json"
              ? "JSON, as the information type says. It is checked as you type."
              : expectedFormat === "Xml"
                ? "XML, as the information type says. It is checked as you type."
                : "JSON or XML - whatever the pipeline expects as its input document."
          }
        >
          <textarea
            id="exchange-payload"
            value={data}
            onChange={(e) => setData(e.target.value)}
            rows={10}
            spellCheck={false}
            placeholder='{"order": { … }}'
            className="w-full resize-y rounded-lg border border-ink-200 bg-white px-3 py-2 font-mono text-xs text-ink-900 placeholder:text-ink-400 focus:border-focus-400 focus:ring-2 focus:ring-focus-100 focus:outline-none"
          />
          <div className="flex items-start justify-between gap-3">
            <p role={problem ? "alert" : undefined} className="min-w-0 break-words">
              {problem && <ProblemText>{problem}</ProblemText>}
            </p>
            <FormatButton value={data} onChange={setData} />
          </div>
        </Field>

        <FormError>{error}</FormError>

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => leave(() => navigate("/exchanges", { replace: true }))}>
            Cancel
          </Button>
          <Button variant="primary" busy={create.isPending || create.isSuccess} onClick={submit} disabled={!!problem}>
            Send in
          </Button>
        </div>
      </div>
    </div>
  );
}
