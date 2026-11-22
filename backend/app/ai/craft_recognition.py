"""Deterministic fallback craft recognition. This is a suggestion, not authenticity evidence."""
from __future__ import annotations

from typing import Any

from .provider import run_json_prompt


async def recognize(description: str, image_present: bool = False) -> dict[str, Any]:
    text = description.lower()
    matches = []
    rules = (
        ("Warli-inspired painting", ("warli", "tribal wall", "white pigment", "geometric")),
        ("Gond-inspired painting", ("gond", "dot", "forest", "line pattern")),
        ("Dokra metal craft", ("dokra", "lost wax", "brass", "metal")),
        ("Madhubani-inspired artwork", ("madhubani", "mithila", "natural dye")),
        ("Handwoven textile", ("woven", "loom", "textile", "cotton", "silk")),
        ("Bamboo craft", ("bamboo", "reed")),
        ("Terracotta pottery", ("terracotta", "clay", "pottery")),
        ("Wooden handicraft", ("wood", "carved", "wooden")),
    )
    for category, terms in rules:
        if any(term in text for term in terms):
            matches.append(category)
    fallback = {
        "possible_categories": matches[:3] or ["Traditional Handicraft"],
        "visual_characteristics": ["Visual review required"] if not image_present else ["Characteristics need community-reviewed analysis"],
        "suggested_tags": sorted(set(matches))[:8],
        "draft_description": description[:1000] or "Community-approved craft description required.",
        "photography_problems": [] if image_present else ["No image supplied; upload a clear photograph for review."],
        "generated": True,
        "requires_human_approval": True,
        "authenticity_warning": "Visual recognition is not proof of origin, tribal affiliation or authenticity.",
    }
    prompt = f"Analyze this optional craft image description and suggest categories. Description: {description[:1500]}"
    return (await run_json_prompt(prompt, fallback))[0]
