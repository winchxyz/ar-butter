# Copyright and licensing

Copyright 2026 winch. All rights not expressly granted are reserved.

    Required Notice: Copyright 2026 winch

`ar-butter` is licensed under the **PolyForm Noncommercial License 1.0.0**. The
full terms are in [LICENSE.md](LICENSE.md), and the canonical text lives at
<https://polyformproject.org/licenses/noncommercial/1.0.0>.

## What that means in practice

**You may**, without asking:

- run it, study it, and experiment with it
- modify it and build new works on top of it
- redistribute it, including your modified versions
- use it for personal study, private entertainment, hobby projects and amateur
  work, and inside charities, schools, public research bodies and government

**You may not** use it for any commercial purpose. That includes selling it,
selling a game or product built from it, bundling it into a paid product,
running it as a paid service, or using it in the course of a business with an
anticipated commercial application.

Redistribution must carry these terms (or the URL above) and the
`Required Notice:` line quoted at the top of this file.

## Deliberate choices

**Not MIT, and not open source.** MIT would let anyone ship this commercially,
which is the one thing this licence exists to prevent. PolyForm Noncommercial is
also *not* an OSI-approved open-source licence, and calling it "open source"
would be wrong — the field-of-use restriction disqualifies it by definition.
"Source-available, noncommercial" is the accurate phrase.

**PolyForm rather than CC BY-NC.** Creative Commons themselves recommend against
using CC licences for software: they do not address patents, source-versus-object
distribution, or warranty disclaimers the way a software licence must. PolyForm
Noncommercial was drafted for software by lawyers, is about 700 words, and grants
an explicit patent licence alongside the copyright one.

**All commercial rights stay with the copyright holder.** A licence that forbids
commercial use by others does not restrict the owner. Selling this on Steam later
needs no relicensing — you would simply ship it under whatever terms you choose,
because you hold the copyright.

## Two things to check before publishing

1. **The copyright holder's name.** It is set to `winch`, taken from this
   machine's git identity. If you intend to enforce this licence, replace it here
   and in `LICENSE.md`'s Required Notice with the legal name of the person or
   company that owns the work.
2. **`public/models/butter.glb` is not covered by this licence** and its
   provenance is unrecorded. This file states nothing about that asset. Before
   any release, establish where it came from and under what terms, especially
   given its wrapper artwork resembles a real dairy brand — that is a trademark
   question independent of copyright. It is currently untracked by git; see
   `.gitignore`.

Third-party dependencies keep their own licences — see [NOTICE.md](NOTICE.md).
Nothing here changes them, and none of them restrict this project's choice of a
noncommercial licence.

This file is a plain-language summary written by a programmer, not a lawyer, and
it is not legal advice. Where it disagrees with `LICENSE.md`, `LICENSE.md` wins.
