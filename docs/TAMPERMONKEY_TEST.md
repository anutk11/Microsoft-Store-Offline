# Tampermonkey field acceptance (0.5.29)
Status: not yet executed in the user's real browser. CI's mock and binary round-trip tests are not a field-test pass.

Use a current Chrome/Edge and Tampermonkey version, a successful multiarchitecture or x64 CI artifact, and a compatible Windows test machine. Record browser/Tampermonkey versions, target OS and architecture, product ID, and package size. Keep Windows trust and licensing checks enabled. Use a disposable VM for deployment and offline launch tests; do not uninstall needed system apps.

1. Enable experimental streaming under advanced settings. Plan a medium-sized compatible product. If the original HTTP CDN requires explicit consent, provide it during planning only if acceptable. Save to a new path. Confirm the transport indicator says Streaming, not Range chunks; record fallback if it occurs.
2. Temporarily disconnect network for about 10 seconds after some bytes have been written, then reconnect. Record the transport indicator's reconnect offset, final SHA-256/verification result, and whether saving completes. Compare with a continuous download of the same exact revision/plan using the same stub, or record why byte comparison is not possible (Store versions may change).
3. Observe browser task manager (Shift+Esc) for tab/extension memory over time, not just a single snapshot. Record baseline, peak and final memory, total bytes and transport mode. A 1 MiB coalescing buffer does not establish an upper bound on the extension's internal buffering.
4. In a separate run, cancel during active streaming and during backoff. Confirm network requests stop, the writable file is aborted, no usable partial installer is published, and note whether browser-managed .crswap remnants remain. Cancellation during metadata lookup/range reads or a pending native file picker may have different latency.
5. Transfer verified EXE to a disposable disconnected Windows VM and follow OFFLINE_TEST.md. Record preflight, explicit consent, deployment, registration and app launch separately. Test absent frameworks, non-ASCII paths and packages-in-use cases separately.

Do not record raw FE3 cookies, signed URLs or authorization headers. Default transport remains the established bounded range path until actual browser streaming, reconnection, cancellation and memory behavior pass.
