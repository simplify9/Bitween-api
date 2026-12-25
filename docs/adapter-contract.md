# The Bitween adapter contract

What Bitween calls on an adapter and what it passes, whatever language the adapter is written in. The machine-readable form is `SW.Bitween.Adapters/Contract/bitween-adapter-contract.v1.json`, with a JSON Schema for each payload beside it. The SDK for each language is built from those files, and so is the conformance check that `bitween adapter test` runs.

This is version 1. Later versions only add things, so an adapter written for version 1 keeps working.

## How Bitween calls an adapter

Bitween calls an adapter's methods **by name**, over the SW-Serverless protocol. The names below are exact and case-sensitive. Payloads are encoded like this:

- A string argument or result is the **raw UTF-8 text**, not a JSON string.
- Any other argument or result is **JSON**, with property names exactly as its schema gives them (`Data`, not `data`).
- A method with no argument receives an empty payload, and one with no result returns an empty payload.

## Kinds

| Kind | Methods | Takes | Returns |
|---|---|---|---|
| `handler`: delivers a message | `Handle` | ExchangeFile | ExchangeFile, the partner's response |
| `mapper`: transforms a message | `Handle` | ExchangeFile | ExchangeFile, mapped |
| `validator`: checks a message before it is accepted | `Validate` | ExchangeFile | ValidationResult |
| `receiver`: fetches files on a schedule | `Initialize` | - | - |
| | `ListFiles` | - | a JSON array of file ids |
| | `GetFile` | a file id | ExchangeFile |
| | `DeleteFile` | a file id | - |
| | `Finalize` | - | - |

A receiver gets one session per run, with calls in this order:
1. `Initialize`
2. `ListFiles`
3. for each file, `GetFile`, then `DeleteFile` once Bitween has safely taken the file in
4. `Finalize`, which is also called after a failure

A file id is whatever `ListFiles` returned, passed back exactly.

The bus and database provider kinds that Bitween's built-in providers implement are .NET-only for now.

## Payloads

**ExchangeFile** ([schema](../SW.Bitween.Adapters/Contract/exchange-file.schema.json))

| Property | Type | |
|---|---|---|
| `Data` | string, required | The content: text, or base64 for binary content. |
| `Filename` | string or null | The file's name, when it has one. |
| `BadData` | boolean | A bad response: a delivery the partner rejected. |
| `ContentType` | string or null | The content's media type, when known. |
| `Hash` | string | SHA-1 of `Data`. .NET adapters write it. Bitween always recomputes it and never trusts the value sent. |

Unknown properties are allowed and ignored.

**ValidationResult** ([schema](../SW.Bitween.Adapters/Contract/validation-result.schema.json))

| Property | Type | |
|---|---|---|
| `Validations` | array of `{"Key": string, "Value": string}`, required | One entry per failure: a code (often the field it concerns) and a message. Empty means it passed. |
| `Success` | boolean | True when `Validations` is empty. Bitween derives it from `Validations`. |

## Settings (startup values)

An adapter declares the settings it reads, called "expects" in the .NET SDK (`Runner.Expect`). For each one: its name, a description, its type (`text`, `multiline`, `number`, `boolean`, `select` or `json`), whether it's required, whether it's secret, and a default. Bitween uses them to:

- **build the settings form** for a subscription that uses the adapter
- **refuse to save** a subscription missing a required setting
- **mask secret settings** wherever they're shown, never log them, and never publish a secret's default
- **fill in defaults** that aren't set

Bitween gets the list in two ways:

1. **From the package's manifest** (`adapter.json` `properties`), without starting the adapter. This is the normal way. `bitween adapter build` writes these properties from the adapter's own declarations, in every language.
2. **By asking the adapter**, for a .NET package whose manifest lists no properties, or that has no manifest: Bitween starts it and asks for its expected startup values, as it always has.

An adapter in another runtime is never started to be asked. It is described from its manifest alone, and a manifest that lists no properties means it expects none.

Each SDK declares settings once, in code: `Runner.Expect` in .NET, `sw.expect` in Python and `expect` in JavaScript and TypeScript. That one declaration feeds both the manifest and the handshake, and `bitween adapter test` fails if the two don't match.

## Receivers that keep a bookmark

A receiver can keep a bookmark through Bitween: where its last good run got to, so the next run takes only what is new. It can't keep one itself, since each run is a new process, possibly on another node. A package says it does by declaring the `bitween-bookmark` contract, version 1, beside `bitween`: `[AdapterContract("bitween-bookmark", 1)]` in .NET, or the same entry in the contracts of a Python or JavaScript adapter. A built-in receiver implements `IKeepsBookmark`.

- Bitween keeps one bookmark per scheduled job and receiver. A job made from a subscription has its id, so for most that is the subscription's. Each run gets it in the setting `__bookmark__`, absent on a first run, by the same double-underscore convention as `__subscriptionId__`.
- Once every item of a run was taken in, and before `Finalize`, Bitween calls `Bookmark` (no argument, a string back, up to 8000 characters) and keeps what it returns. Empty keeps the bookmark as it was. A run in which any item failed doesn't call it, so the bookmark never moves past something that wasn't received; at worst items are taken again.
- What the bookmark holds is the receiver's own business: a time, an id, a cursor, or a small JSON object of them.
- `GET /api/subscriptions/bookmark?subscriptionId=` shows it (add `&scheduledJobId=` when more than one job runs the subscription), and `POST /api/subscriptions/{id}/forgetbookmark` forgets it, so the next run starts from the beginning; the subscription's runs panel shows it with a **Forget bookmark** button. Forgetting needs `subscriptions.operate` and is in the audit trail.

`bitween adapter test` checks a receiver that declares the contract: that it has `Bookmark`, and that it answers.

## Errors and rejections

A call fails when the adapter raises an error. Bitween records the error's type and message on the exchange, and the subscription's retry policy decides what happens next. An error whose message starts with `{{retryAfter:SECONDS}}` asks for the retry to wait at least that long; see [Retries](retries-and-alerts.md#when-an-adapter-says-when-to-try-again).

A handler whose partner **rejected** the message doesn't fail. It returns the partner's answer with `BadData` set to true. That's how Bitween tells "the partner said no", which a retry won't fix, from "we couldn't reach the partner", which it might.

## In each language

| Language | Package | Kinds |
|---|---|---|
| .NET | `SimplyWorks.Bitween.Adapters` (`SW.Bitween.Adapters`), with `SimplyWorks.Serverless.Sdk` | `IBitweenHandler`, `IBitweenMapper`, `IBitweenValidator`, `IBitweenReceiver`, with `ExchangeFile` and `ValidationResult` |
| Python 3.12 or later | `simplyworks-bitween` (`sdk/python`, imported as `simplyworks_bitween`), with `sw-serverless` | `Handler`, `Mapper`, `Validator`, `Receiver`, with `ExchangeFile` and `ValidationResult` |
| JavaScript and TypeScript, Node 22 or later | `@simplify9/bitween` (`sdk/node`), with `@simplyworks/sw-serverless` | `Handler`, `Mapper`, `Validator`, `Receiver`, with `ExchangeFile` and `ValidationResult` |

`sw-serverless` and `@simplyworks/sw-serverless` are SW-Serverless's SDKs: they run the adapter and declare its settings. The Bitween packages add the four kinds and their payloads. `bitween adapter build` vendors both into every Python and Node package it builds, so neither has to be installed from a package registry. See [Custom adapters](adapters.md#custom-adapters).

Python and Node adapters connect to Bitween over a Unix domain socket, so they run only on Linux and macOS hosts.

.NET adapters built on `SW.PrimitiveTypes` (`IInfolinkHandler`, `IInfolinkValidator`, `IInfolinkReceiver`, `XchangeFile`) keep working unchanged. They use the same method names and produce the same JSON, which the tests in `SW.Bitween.UnitTests/AdapterContractTests.cs` check.
