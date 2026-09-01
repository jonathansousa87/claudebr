# Codex Fase 1.5 benchmark fixture

This tiny package contains a request-options builder used by a hypothetical
HTTP client. The builder has a small defect in its default handling.

The behavioral contract is:

- omitted options use every documented default;
- caller-provided scalar options override their defaults;
- caller-provided headers add to the default headers instead of deleting them;
- neither the caller's object nor the defaults are mutated.

The benchmark task is to inspect this repository, fix the implementation, and
run the existing test command. Do not edit tests, package metadata, or add
dependencies.
