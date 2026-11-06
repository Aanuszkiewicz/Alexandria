#!/usr/bin/env python3
"""
Seed Sample Wikipedia Corpus Generator
Generates a curated sample of vital articles for local testing of:
- LanceDB SQ8 256-dim vector indexing
- Tantivy BM25 inverted lexical indexing
- Reciprocal Rank Fusion (RRF) and FlashRank cross-encoder reranking
"""

import json
import os
import sys

SAMPLE_ARTICLES = [
    {
        "article_id": 28491,
        "article_title": "Fast ion conductor",
        "section_path": "Applications > Solid electrolytes",
        "stratum": 0,
        "text": "Solid ion conductors, often referred to as fast ion conductors or superionic conductors, allow the rapid migration of ions through a rigid crystal lattice. In solid-state battery applications, these materials substitute flammable liquid organic electrolytes to enhance electrochemical stability and energy density. Ceramic lithium superionic conductors typically demonstrate room-temperature ionic conductivities exceeding 10^-3 S/cm."
    },
    {
        "article_id": 19482,
        "article_title": "Solid-state battery",
        "section_path": "Failure mechanisms > Dendrite growth",
        "stratum": 0,
        "text": "Dendrite penetration across ceramic separators remains the principal failure mechanism during high-rate charging. Localized current constriction at grain boundaries induces non-uniform lithium dissolution and short-circuits. Interlayer lithium alloys (such as Li-In or Li-Mg) provide uniform lithium deposition and minimize mechanical stress concentrations at the solid electrolyte interface."
    },
    {
        "article_id": 48291,
        "article_title": "James Webb Space Telescope",
        "section_path": "Instruments > NIRCam",
        "stratum": 0,
        "text": "The Near-Infrared Camera (NIRCam) is an infrared imager which has a spectral coverage ranging from the edge of the visible (0.6 µm) through the near infrared (5 µm). NIRCam also serves as the observatory's wavefront sensor, which is required for wavefront sensing and control activities. It was built by a team led by the University of Arizona, with prime contractor Lockheed Martin."
    },
    {
        "article_id": 48292,
        "article_title": "James Webb Space Telescope",
        "section_path": "Instruments > MIRI",
        "stratum": 0,
        "text": "The Mid-Infrared Instrument (MIRI) measures the mid-to-long-infrared wavelength range from 5 to 28 µm. It contains both a mid-infrared camera and an imaging spectrometer. MIRI was developed as a collaboration between NASA and a consortium of European astronomical institutes."
    },
    {
        "article_id": 10593,
        "article_title": "Quantum Hall effect",
        "section_path": "Overview > Topological invariants",
        "stratum": 0,
        "text": "The integer quantum Hall effect is an exact quantization of the Hall conductance in two-dimensional electron systems subject to low temperatures and strong magnetic fields. The quantization integer corresponds to the first Chern number, a topological invariant characterizing the fiber bundle of electronic wavefunctions."
    },
    {
        "article_id": 78201,
        "article_title": "Graphene",
        "section_path": "Electronic properties > Dirac fermions",
        "stratum": 0,
        "text": "Graphene is an allotrope of carbon consisting of a single layer of atoms arranged in a two-dimensional honeycomb lattice nanostructure. Electrons propagating through graphene behave as massless relativistic quasi-particles (Dirac fermions) described by the 2D Dirac equation rather than the Schrödinger equation."
    },
    {
        "article_id": 99302,
        "article_title": "Lithium iron phosphate battery",
        "section_path": "Lead Section",
        "stratum": 1,
        "text": "The lithium iron phosphate battery (LiFePO4 battery) or LFP battery is a type of lithium-ion battery using lithium iron phosphate as the cathode material, and a graphitic carbon electrode with a metallic backing as the anode. LFP batteries offer longer cycle life, high current ratings, and enhanced thermal stability compared to conventional nickel-manganese-cobalt chemistries."
    }
]

def generate_sample_corpus(output_path: str):
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    
    records = []
    chunk_counter = 1000001
    
    for article in SAMPLE_ARTICLES:
        record = {
            "chunk_id": chunk_counter,
            "article_id": article["article_id"],
            "article_title": article["article_title"],
            "section_path": article["section_path"],
            "stratum": article["stratum"],
            "text": article["text"],
            # Mock 256-dim unit vector for testing
            "vector": [0.0] * 256
        }
        records.append(record)
        chunk_counter += 1

    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(records, f, indent=2)

    print(f"Successfully generated {len(records)} sample chunks at: {output_path}")

if __name__ == "__main__":
    out_dir = os.path.join(os.path.dirname(__file__), "..", "..", "data", "sample_corpus.json")
    generate_sample_corpus(os.path.abspath(out_dir))
