# Evidence-based judgments

Call `batch_verify` with `{"question":"Is there a deadline?","items":["Due Friday."]}`. An example verdict is `{"label":"yes","evidence":"Friday","start":4,"end":10}`. The result is an ordered `verdicts` array. Supply up to 100 texts and optional choices. Lev checks the first exact occurrence of a nonblank quote and its allowed label. Offsets are UTF-16 units with an exclusive end. Invalid or missing quotes produce null fields. Exact matching verifies provenance only. Review whether the quote actually supports the judgment.
