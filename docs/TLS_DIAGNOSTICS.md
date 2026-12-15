# Live TLS evidence and diagnostic procedure

Baseline [run 49197923065](https://github.com/anutk11/Microsoft-Store-Offline/actions/runs/49197923065), 2026-12-14 UTC:

- Windows Server 2022: Node v22.23.5, `--use-system-ca`, public endpoints and all three real overlays passed.
- Ubuntu 26.04 (ubuntu-latest image): same Node v22.23.5 and flag; catalog succeeded through StoreEdge, DisplayCatalog returned 403; FE3 GetCookie failed for all three with UNABLE_TO_GET_ISSUER_CERT_LOCALLY. No FE3 payload stage was reached.
- Separate Windows profile comparison logged ERR_TLS_CERT_ALTNAME_INVALID for tlu.dl.delivery.mp.microsoft.com; explicitly permitted original HTTP payloads succeeded. This does not authorize HTTP for catalog or SOAP metadata.

The HTTPS targets are fixed Microsoft endpoints; the FE3 POST must use HTTPS. The Node diagnostic driver is not a real Tampermonkey/MV3 browser transport. Windows and Linux load system trust differently (Windows certificate store vs OpenSSL defaults), as documented at https://nodejs.org/learn/http/enterprise-network-configuration . The exact missing issuer/peer chain is not yet established. AIA fetching and partial intermediate chains remain hypotheses, not proven causes.

The live job now emits Node/OpenSSL/platform versions, whether the system CA flag is enabled, CA counts, and independent hostname-verified TLS handshake outcomes for three fixed hosts. No raw certificates, certificate-store paths, secrets, or signed URLs are logged. A successful handshake records protocol and observed chain depth, not full proof of FE3 behavior. A failed handshake remains a failed observation. The existing live FE3 job must still fail if required endpoint acceptance fails. No new CA import, TLS verification bypass or fake green status.

Compare each platform's trusted CA source, hostname/SNI, handshake outcome, then actual SOAP result. If the trust chain cannot be validated using normal trust stores, classify the runner/endpoint combination as failed and retain the report. Do not classify a product-wide failure or claim a fixed external service without evidence.

Linux also runs the system OpenSSL client on the same three fixed names. Each independent handshake requires hostname validation, SNI and immediate termination on verification failure. The report retains only the outcome, numeric verification error and depth when available. Depth zero refers to the leaf. Different connections may reach different servers. Agreement between the clients cannot identify a missing issuer on its own. An unavailable client or unrecognized output never counts as success. These observations do not change how the live requests are sent or evaluated.
