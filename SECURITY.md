# Security Policy

## Supported versions

The latest release line, **0.19.x**, receives security fixes. Older versions are not supported.

## Reporting a vulnerability

Please report suspected vulnerabilities privately through GitHub's private vulnerability reporting:

https://github.com/catalyst126/vcf-manager/security/advisories/new

Do not open a public issue for a suspected vulnerability. Include the version, steps to reproduce, the affected file or field, and any proof-of-concept `.vcf` (remove real contact data first).

## Scope

This is a client-side, local-only app. In scope: parsing and rendering of untrusted `.vcf` files, file and field handling, exported output, and the local preview server's headers. Out of scope: the absence of a server (there is none), network attacks (the app makes no network calls), and vulnerabilities in your browser or operating system.

## Response

We aim to acknowledge a report within **7 days** and provide a fix or mitigation plan within **30 days** for confirmed issues. Timelines may vary with severity and complexity.
