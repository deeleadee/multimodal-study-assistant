"""Builds the two sample PDFs that questions.sample.json asks about.

    parser/.venv/bin/python evaluation/make_sample.py

The facts asked for in figure questions appear only inside the drawings, never in the
page text or captions. That is what lets the evaluation tell the two retrieval modes apart.
"""

import io
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Circle, FancyArrowPatch, Polygon, Rectangle
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

OUT = Path(__file__).parent / "sample"
styles = getSampleStyleSheet()
BODY = ParagraphStyle("body", parent=styles["BodyText"], fontSize=10.5, leading=15, spaceAfter=9)
HEAD = ParagraphStyle("head", parent=styles["Heading1"], fontSize=17, leading=22, spaceAfter=10)
CAPTION = ParagraphStyle("caption", parent=BODY, fontSize=9, leading=12, textColor=colors.HexColor("#444444"))


def canvas(width=6.2, height=3.2, xlim=(0, 10), ylim=(0, 5)):
    figure, axes = plt.subplots(figsize=(width, height))
    axes.set_xlim(*xlim)
    axes.set_ylim(*ylim)
    axes.axis("off")
    return figure, axes


def arrow(axes, start, end, label="", bend=0.0, offset=(0, 0.22), gap=14):
    axes.add_patch(
        FancyArrowPatch(start, end, arrowstyle="-|>", mutation_scale=13, shrinkA=gap, shrinkB=gap,
                        connectionstyle=f"arc3,rad={bend}", color="black", lw=1.2)
    )
    if label:
        axes.text((start[0] + end[0]) / 2 + offset[0], (start[1] + end[1]) / 2 + offset[1], label,
                  ha="center", va="center", fontsize=9)


def node(axes, x, y, label, radius=0.42, fill="white"):
    axes.add_patch(Circle((x, y), radius, fc=fill, ec="black", lw=1.3, zorder=3))
    axes.text(x, y, label, ha="center", va="center", fontsize=10, zorder=4)


def box(axes, x, y, w, h, label):
    axes.add_patch(Rectangle((x - w / 2, y - h / 2), w, h, fc="white", ec="black", lw=1.3, zorder=3))
    axes.text(x, y, label, ha="center", va="center", fontsize=9, zorder=4)


def circuit():
    figure, axes = canvas()
    for xs, ys in [((1, 1), (0.8, 2.1)), ((1, 1), (2.7, 4)), ((1, 2.5), (4, 4)), ((4.2, 8.5), (4, 4)),
                   ((1, 8.5), (0.8, 0.8)), ((6, 6), (4, 3.1)), ((6, 6), (1.7, 0.8)),
                   ((8.5, 8.5), (4, 3.1)), ((8.5, 8.5), (1.7, 0.8))]:
        axes.plot(xs, ys, color="black", lw=1.4)
    axes.add_patch(Circle((1, 2.4), 0.32, fc="white", ec="black", lw=1.4))
    axes.text(1.5, 2.4, "V = 12 V", va="center", fontsize=9)
    box(axes, 3.35, 4, 1.7, 0.55, "R1 = 220 Ω")
    box(axes, 6, 2.4, 1.5, 1.4, "R2\n330 Ω")
    box(axes, 8.5, 2.4, 1.5, 1.4, "R3\n470 Ω")
    return figure


def half_adder():
    figure, axes = canvas()
    box(axes, 5.6, 3.7, 1.7, 0.9, "XOR")
    box(axes, 5.6, 1.3, 1.7, 0.9, "AND")
    for label, y, turn in [("A", 3.9, 2.4), ("B", 3.5, 3.2)]:
        axes.text(0.7, y, label, va="center", fontsize=11)
        axes.plot([1.1, 4.75], [y, y], color="black", lw=1.3)
        low = 1.5 if label == "A" else 1.1
        axes.plot([turn, turn, 4.75], [y, low, low], color="black", lw=1.3)
        axes.plot([turn], [y], "ko", ms=4)
    for y, label in [(3.7, "Sum"), (1.3, "Carry")]:
        axes.plot([6.45, 8.3], [y, y], color="black", lw=1.3)
        axes.text(8.5, y, label, va="center", fontsize=11)
    return figure


def detector_states():
    figure, axes = canvas(6.4, 3.2)
    places = {"S0": (1.2, 2.5), "S1": (3.8, 2.5), "S2": (6.4, 2.5), "S3": (9.0, 2.5)}
    for name, (x, y) in places.items():
        node(axes, x, y, name, 0.5, "#e4e4e4" if name == "S3" else "white")
    arrow(axes, places["S0"], places["S1"], "1", gap=18)
    arrow(axes, places["S1"], places["S2"], "0", gap=18)
    arrow(axes, places["S2"], places["S3"], "1", gap=18)
    arrow(axes, places["S2"], places["S0"], "0", bend=-0.45, offset=(0, -1.45), gap=18)
    arrow(axes, places["S3"], places["S2"], "0", bend=-0.6, offset=(0, -1.0), gap=18)
    axes.text(9.0, 3.4, "output = 1", ha="center", fontsize=9)
    return figure


def led_curves():
    figure, axes = plt.subplots(figsize=(6, 3.3))
    for name, knee, style in [("red", 1.9, "-"), ("green", 2.4, "--"), ("blue", 3.1, ":")]:
        volts = [knee - 0.5 + i * 0.01 for i in range(66)]
        axes.plot(volts, [20 * 2.718 ** ((v - knee) / 0.13) for v in volts], "k" + style, label=name)
        axes.plot([knee], [20], "ko", ms=4)
        axes.annotate(f"{knee} V", (knee, 20), xytext=(-32, 4), textcoords="offset points", fontsize=9)
    axes.set(xlabel="Forward voltage (V)", ylabel="Current (mA)", ylim=(0, 45), xlim=(1.2, 3.6))
    axes.legend(fontsize=8)
    axes.grid(alpha=0.3)
    return figure


def search_tree():
    figure, axes = canvas(6.2, 3.4)
    places = {50: (5, 4.4), 27: (2.6, 3.1), 71: (7.4, 3.1), 14: (1.3, 1.7), 38: (3.9, 1.7),
              62: (6.1, 1.7), 89: (8.7, 1.7), 56: (5.3, 0.5)}
    for a, b in [(50, 27), (50, 71), (27, 14), (27, 38), (71, 62), (71, 89), (62, 56)]:
        axes.plot(*zip(places[a], places[b]), color="black", lw=1.2)
    for value, (x, y) in places.items():
        node(axes, x, y, str(value))
    return figure


def flowchart():
    figure, axes = canvas(6.2, 4.6, ylim=(0, 8))
    box(axes, 5, 7.4, 3.2, 0.7, "low = 0, high = n - 1")
    for x, y, label in [(5, 5.8, "low <= high?"), (5, 3.6, "a[mid] = key?")]:
        axes.add_patch(Polygon([(x, y + 0.75), (x + 1.7, y), (x, y - 0.75), (x - 1.7, y)], fc="white", ec="black", lw=1.3))
        axes.text(x, y, label, ha="center", va="center", fontsize=8.5)
    box(axes, 8.8, 5.8, 1.7, 0.7, "return -1")
    box(axes, 8.8, 3.6, 1.7, 0.7, "return mid")
    box(axes, 5, 1.3, 4.2, 1.1, "a[mid] < key: low = mid + 1\notherwise: high = mid - 1")
    arrow(axes, (5, 7.05), (5, 6.55), gap=0)
    arrow(axes, (5, 5.05), (5, 4.35), "yes", offset=(0.4, 0), gap=0)
    arrow(axes, (6.7, 5.8), (7.95, 5.8), "no", gap=0)
    arrow(axes, (6.7, 3.6), (7.95, 3.6), "yes", gap=0)
    arrow(axes, (5, 2.85), (5, 1.85), "no", offset=(0.4, 0), gap=0)
    axes.plot([2.9, 1.6, 1.6], [1.3, 1.3, 5.8], color="black", lw=1.2)
    arrow(axes, (1.6, 5.8), (3.3, 5.8), gap=0)
    return figure


def process_states():
    figure, axes = canvas(6.4, 3.2)
    places = {"New": (1, 4), "Ready": (3.6, 4), "Running": (6.8, 4), "Exit": (9.2, 4), "Waiting": (5.3, 1)}
    for name, (x, y) in places.items():
        box(axes, x, y, 1.4, 0.7, name)
    arrow(axes, (1.7, 4), (2.9, 4), "admit", gap=0)
    arrow(axes, (4.3, 4.15), (6.1, 4.15), "dispatch", gap=0)
    arrow(axes, (6.1, 3.8), (4.3, 3.8), "time-out", offset=(0, -0.25), gap=0)
    arrow(axes, (7.5, 4), (8.5, 4), "release", gap=0)
    arrow(axes, (6.8, 3.65), (6.0, 1.0), "event wait", offset=(0.95, 0), gap=0)
    arrow(axes, (4.6, 1.0), (3.6, 3.65), "event occurs", offset=(-1.1, 0), gap=0)
    return figure


def waiting_times():
    figure, axes = plt.subplots(figsize=(5.8, 3.1))
    bars = axes.bar(["FCFS", "SJF", "Round robin", "Priority"], [17, 7, 11, 9], color="#8a8a8a", width=0.55)
    axes.bar_label(bars, fontsize=9)
    axes.set_ylabel("Average waiting time (ms)")
    axes.set_ylim(0, 20)
    return figure


def weighted_graph():
    figure, axes = canvas(6.2, 3.3)
    places = {"A": (1, 2.5), "B": (3.8, 4.2), "C": (3.8, 0.8), "D": (6.8, 4.2), "E": (6.8, 0.8), "F": (9.2, 2.5)}
    for a, b, weight, dx, dy in [("A", "B", 4, -0.2, 0.3), ("A", "C", 2, -0.2, -0.3), ("B", "D", 5, 0, 0.3),
                                 ("C", "B", 1, 0.3, 0), ("C", "E", 8, 0, -0.3), ("D", "E", 3, 0.3, 0),
                                 ("D", "F", 6, 0.2, 0.3), ("E", "F", 2, 0.2, -0.3)]:
        (x1, y1), (x2, y2) = places[a], places[b]
        axes.plot([x1, x2], [y1, y2], color="black", lw=1.2)
        axes.text((x1 + x2) / 2 + dx, (y1 + y2) / 2 + dy, str(weight), ha="center", va="center", fontsize=10)
    for name, (x, y) in places.items():
        node(axes, x, y, name)
    return figure


def picture(figure, caption):
    buffer = io.BytesIO()
    figure.savefig(buffer, format="png", dpi=170, bbox_inches="tight", facecolor="white")
    width, height = figure.get_size_inches()
    plt.close(figure)
    buffer.seek(0)
    shown = 13 * cm
    return [Spacer(1, 6), Image(buffer, width=shown, height=shown * height / width), Paragraph(caption, CAPTION)]


def table(rows, caption):
    grid = Table(rows, hAlign="LEFT", colWidths=[5 * cm] + [3.6 * cm] * (len(rows[0]) - 1))
    grid.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.6, colors.black), ("FONTSIZE", (0, 0), (-1, -1), 9.5),
                              ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold")]))
    return [Spacer(1, 6), Paragraph(caption, CAPTION), grid, Spacer(1, 8)]


def page(title, *parts):
    story = [Paragraph(title, HEAD)]
    for part in parts:
        story.extend(part if isinstance(part, list) else [Paragraph(part, BODY)])
    return [*story, PageBreak()]


def build(name, title, pages):
    document = SimpleDocTemplate(str(OUT / name), pagesize=A4, title=title, author="Study assistant sample",
                                 leftMargin=2.3 * cm, rightMargin=2.3 * cm, topMargin=2 * cm, bottomMargin=2 * cm,
                                 invariant=1)
    document.build([part for one in pages for part in one])


def main():
    OUT.mkdir(exist_ok=True)
    build("digital-circuits-notes.pdf", "Digital circuits notes", [
        page("1. Number systems",
             "Digital circuits represent information with two voltage levels, written as 0 and 1. A group of four bits is called a nibble, and a group of eight bits is called a byte.",
             "Signed integers are usually stored in two's complement. To negate a number in two's complement, invert every bit and then add 1. With n bits the range runs from -2^(n-1) to 2^(n-1) - 1, so an 8-bit signed integer covers -128 to 127.",
             "Gray code orders the numbers so that neighbouring values differ in exactly one bit. It is used in rotary encoders, where a misread bit during a change must not produce a large error."),
        page("2. Resistor networks",
             "Resistors in series share the same current, and their resistances add. Resistors in parallel share the same voltage, and the reciprocals of their resistances add.",
             "Kirchhoff's current law states that the currents entering a node sum to the currents leaving it. Kirchhoff's voltage law states that the voltages around any closed loop sum to zero.",
             picture(circuit(), "Figure 1: A source driving one series resistor and two parallel resistors.")),
        page("3. Adders",
             "A half adder takes two input bits and produces two output bits. It has no input for a carry from an earlier stage, so it can only be used for the lowest bit of a sum.",
             "A full adder accepts a third input, the carry in. A ripple-carry adder chains full adders, and its delay grows linearly with the number of bits because each stage waits for the one before it.",
             picture(half_adder(), "Figure 2: Gate-level drawing of the half adder.")),
        page("4. Sequential logic",
             "A latch is level-sensitive: its output can change for as long as the enable input is active. A flip-flop is edge-triggered: it samples its input only at the clock edge.",
             "Setup time is how long the input must be stable before the clock edge. Hold time is how long it must stay stable after the edge. Breaking either can cause metastability.",
             table([["Flip-flop", "Setup time (ns)", "Hold time (ns)"], ["Type A", "20", "5"], ["Type B", "12", "3"],
                    ["Type C", "3", "1.5"]], "Table 1: Timing of the three flip-flops used in the lab.")),
        page("5. State machines",
             "A finite state machine has a set of states and moves between them on each clock edge. In a Moore machine the output depends only on the current state. In a Mealy machine it depends on the current state and the input.",
             "The machine drawn here watches a serial input and raises its output when it has seen the pattern it was designed for.",
             picture(detector_states(), "Figure 3: State diagram of the sequence detector.")),
        page("6. Light-emitting diodes",
             "An LED conducts only when forward biased, and its current rises steeply with voltage. A series resistor is therefore needed to limit the current.",
             "The colour of the light depends on the band gap of the semiconductor, not on the colour of the plastic case.",
             picture(led_curves(), "Figure 4: Measured current against forward voltage for three LEDs, with the 20 mA points marked.")),
    ])
    build("algorithms-and-os-notes.pdf", "Algorithms and operating systems notes", [
        page("1. Asymptotic notation",
             "Big O notation gives an upper bound on growth, Omega gives a lower bound, and Theta gives both. Constant factors and lower-order terms are dropped.",
             "Merge sort takes O(n log n) time in every case and needs O(n) extra memory. Quicksort takes O(n log n) time on average but O(n^2) in the worst case, which happens when the pivots split the data badly."),
        page("2. Binary search trees",
             "In a binary search tree, every key in the left subtree of a node is smaller than the node's key, and every key in the right subtree is larger. An in-order traversal therefore visits the keys in sorted order.",
             "Search takes time proportional to the height of the tree. A tree built from sorted input degenerates into a linked list, which is why balanced variants such as AVL trees rotate nodes after an insertion.",
             picture(search_tree(), "Figure 1: The example tree used in the exercises.")),
        page("3. Binary search",
             "Binary search finds a key in a sorted array by halving the range on every step, so it makes at most about log2(n) + 1 comparisons.",
             "Computing the midpoint as (low + high) / 2 can overflow in languages with fixed-size integers. Writing it as low + (high - low) / 2 avoids the problem.",
             picture(flowchart(), "Figure 2: Flowchart of the search loop.")),
        page("4. Processes",
             "A process is a program in execution, with its own address space. Threads of the same process share that address space but have separate stacks and registers.",
             "A context switch saves the state of one process and loads the state of another. It is pure overhead, because no useful work is done during the switch.",
             picture(process_states(), "Figure 3: Life cycle of a process.")),
        page("5. CPU scheduling",
             "First come, first served runs jobs in arrival order, and short jobs can get stuck behind long ones. This is called the convoy effect. Shortest job first is optimal for average waiting time but needs to know the job lengths in advance.",
             table([["Process", "Arrival (ms)", "Burst (ms)"], ["P1", "0", "24"], ["P2", "1", "3"], ["P3", "2", "6"]],
                   "Table 1: The workload used in the scheduling exercise."),
             picture(waiting_times(), "Figure 4: Measured results for the four schedulers on the lab workload.")),
        page("6. Shortest paths and deadlock",
             "Dijkstra's algorithm grows a set of nodes whose shortest distance is known. It requires every edge weight to be non-negative. With a binary heap it runs in O((V + E) log V) time.",
             "Deadlock needs four conditions at once: mutual exclusion, hold and wait, no preemption, and circular wait. Removing any one of them prevents it.",
             picture(weighted_graph(), "Figure 5: The weighted graph for the shortest-path exercise.")),
    ])


if __name__ == "__main__":
    main()
