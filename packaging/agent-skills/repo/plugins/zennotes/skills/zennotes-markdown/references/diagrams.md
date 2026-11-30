# Diagram scaffolds

Each fence below renders as a figure in ZenNotes. Copy the one that fits, change the
numbers and labels, and keep the fence language exactly as written. The rules for
choosing a renderer are in `note-shapes.md`, under "Formatting rules".

<!-- generated:diagram-scaffolds -->
Vectors / geometric figures (TikZ):

```tikz
\usetikzlibrary{arrows.meta,calc}
\begin{tikzpicture}[>=Stealth,scale=1.1]
  \draw[->,gray] (-0.5,0)--(4.5,0) node[right]{$x$};
  \draw[->,gray] (0,-0.5)--(0,3.5) node[above]{$y$};
  \draw[->,very thick,blue] (0,0)--(3,2)
    node[midway,above left]{$\mathbf{u}$};
  \node[below right] at (3,2) {$(3,2)$};
\end{tikzpicture}
```

Cartesian function plot:

```function-plot
{
  "title": "y = x^2",
  "grid": true,
  "xAxis": { "domain": [-3, 3] },
  "yAxis": { "domain": [-1, 9] },
  "data": [{ "fn": "x^2" }]
}
```

Interactive construction:

```jsxgraph
{
  "boundingbox": [-1, 4, 4, -1],
  "axis": true,
  "objects": [
    { "id": "P", "type": "point", "args": [1, 1], "attributes": { "name": "P" } },
    { "id": "Q", "type": "point", "args": [3, 2], "attributes": { "name": "Q" } },
    { "type": "line", "args": ["@P", "@Q"] }
  ]
}
```

Process / flow:

```mermaid
flowchart LR
  A[Start] --> B{Decision}
  B -- yes --> C[Do X]
  B -- no --> D[Do Y]
```

Architecture:

```d2
direction: right
app: Desktop app {
  ui: Renderer
  main: Main process
  ui -> main: IPC
}
cloud: Sync server {shape: cloud}
app.main -> cloud: sync
```

Adjust these. Don't invent ASCII replacements.
<!-- /generated:diagram-scaffolds -->
