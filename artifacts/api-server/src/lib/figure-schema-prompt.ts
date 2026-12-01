// The science figure schema, as prompt lines for GAMSAT units whose stimulus
// carries a chart (science units, social-science data units). Matches what
// chem-figures.ts, science-plot.ts and science-figures.ts accept.

export function scienceFigurePromptLines(): string[] {
  return [
    "A chart goes in stimulus.diagram as { \"figure\": { … }, \"caption\": \"Figure 1. …\" }. Choose the chart a real exam paper would use for this data. Figure types:",
    "  xy_plot: { \"type\": \"xy_plot\", \"xRange\": [a, b], \"yRange\": [c, d], \"xLabel\", \"yLabel\", \"xScale\"?: \"linear\"|\"log\", \"yScale\"?: \"linear\"|\"log\", \"y2\"?: { \"range\": [e, f], \"label\", \"scale\"? } (a second, right-hand y axis), \"series\": [ … up to 6 ], \"hlines\"?, \"vlines\"?, \"labels\"?: [{ \"x\", \"y\", \"text\" }], \"regions\"?: [{ \"points\": [[x, y], …], \"label\" }] (shaded areas, e.g. phases) }",
    "    each series: { \"kind\": \"points\"|\"line\"|\"curve\"|\"step\"|\"area\"|\"bar\", \"label\"?, \"axis\"?: \"left\"|\"right\", \"dash\"?: \"solid\"|\"dashed\"|\"dotted\", \"marker\"?: \"circle\"|\"square\"|\"triangle\"|\"diamond\"|\"none\", \"stack\"? (areas in the same stack sit on each other), and EITHER \"points\": [[x, y], …] (measured data, up to 40) with optional \"errors\": [± per point] and \"sizes\": [1–10 per point, bubble size] OR \"model\": { \"name\", \"params\", \"from\"?, \"to\"? } }",
    "    models (the app computes the curve; use a model for any curve that follows a standard relationship, raw points for measured data):",
    "      hill { bottom, top, ec50 > 0, n > 0 } (sigmoidal: dose–response, oxygen dissociation); michaelis_menten { vmax > 0, km > 0 }; lineweaver_burk { vmax > 0, km > 0 } (x is 1/[S], y is 1/v);",
    "      exponential { a, k } (y = a·e^(kx)); logistic { cap > 0, r > 0, x0 }; linear { m, c }; gaussian_peaks { baseline, peaks: [{ center, height, width > 0 }] up to 8 } (spectra, chromatograms);",
    "      titration { type: \"weak_acid_strong_base\"|\"strong_acid_strong_base\", ca, va (mL), cb, pka (weak acid only) } (x is mL of base added, y is pH)",
    "    log axes need a positive range. Kaplan–Meier curves are step series; cumulative frequency is a line; histograms are bar series; pressure–volume loops and traces are line series of points.",
    "  ternary: { \"type\": \"ternary\", \"corners\": [\"A\", \"B\", \"C\"], \"points\": [{ \"a\", \"b\", \"c\", \"label\"? }] (percentages adding to 100), \"regions\"?: [{ \"vertices\": [{ \"a\", \"b\", \"c\" }, …], \"label\" }], \"grid\"?: 10|20 }",
    "  nomogram: { \"type\": \"nomogram\", \"scales\": [{ \"label\", \"min\", \"max\", \"scale\": \"linear\"|\"log\" }] (2–4 parallel scales a straight line links), \"reading\"?: [one value per scale] }",
    "  multi_panel: { \"type\": \"multi_panel\", \"layout\": \"row\"|\"column\", \"panels\": [{ \"letter\": \"A\", \"figure\": { …any type above except multi_panel } }] (2–3 panels) }",
    "  box_plot: { \"type\": \"box_plot\", \"yLabel\", \"yRange\": [a, b], \"groups\": [{ \"label\", \"min\", \"q1\", \"median\", \"q3\", \"max\", \"outliers\"?: [] }] (up to 8) }",
    "  heatmap: { \"type\": \"heatmap\", \"xLabels\": [], \"yLabels\": [], \"values\": [[…one row per y label…]], \"xTitle\"?, \"yTitle\"?, \"legendLabel\"? } (up to 12×12)",
    "  radar: { \"type\": \"radar\", \"axes\": [3–8 labels], \"range\": [min, max], \"series\": [{ \"label\", \"values\": [one per axis] }] (up to 4) }",
    "Put the values a question needs at labelled points or gridlines, so they can be read without a calculator.",
  ];
}
