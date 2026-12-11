# Report format

`writeReport(outDir, report)` writes `report.json` and `report.html` from the same `Report` object. The JSON Schema at `schemas/report.schema.json` defines the version 1 report shape. Screenshot paths are relative to `report.html`, so the report can be moved together with its `screenshots/` directory and opened offline.

The HTML includes every primitive leaf in `run`, `summary`, `checks`, and `findings`. Each value has a dotted `data-field` path and a `data-value` attribute containing JSON encoding, which preserves strings, numbers, booleans, and nulls. Finding sections expose their stable ID through `data-finding-id`. The image is shown at its intrinsic size and uses the highlight already baked into the PNG. `highlightRect` is relative to the top-left of that PNG.

Build and regenerate the checked-in example with:

```powershell
npm run build
node examples/report/create-example.mjs
```

Run the report tests with `npm test`. They validate the example against the schema, extract every field from the HTML in Chromium, compare the extracted typed values with JSON, and verify that an invalid report is rejected.
