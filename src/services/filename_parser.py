import json
import re
from pathlib import Path
from typing import Dict, List, Optional

from src.engine import config

# Hyphen, en dash, em dash: any one in a pattern matches any of them in a filename.
_DASHES = "-\u2013\u2014"
_DASH_CLASS = "[" + re.escape(_DASHES) + "]"
_TOKEN_RE = re.compile(r"\{([^{}]+)\}")


def _escape_literal(text: str) -> str:
    return "".join(_DASH_CLASS if c in _DASHES else re.escape(c) for c in text)


def derive_preset_label(pattern: str) -> str:
    """Turn a tokenized pattern into a readable preset label."""

    def _replace(match: re.Match) -> str:
        token = match.group(1).strip()
        if token.lower() == "ignore":
            return "..."
        return token

    return _TOKEN_RE.sub(_replace, pattern).strip()


def load_parser_config() -> dict:
    """Read filename parser tokens and presets from config.PARSER_PRESETS_PATH."""
    path = config.PARSER_PRESETS_PATH
    if not path.exists():
        return {"tokens": [], "presets": []}
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    return {
        "tokens": data.get("tokens", []),
        "presets": data.get("presets", []),
    }


def _save_parser_config(data: dict) -> None:
    path = config.PARSER_PRESETS_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(data, indent=4, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


def add_parser_preset(value: str, label: Optional[str] = None) -> dict:
    """Validate and append a new preset to config.PARSER_PRESETS_PATH."""
    cleaned_value = value.strip()
    if not cleaned_value or not _TOKEN_RE.search(cleaned_value):
        raise ValueError(
            "Pattern must contain at least one token (e.g. {Artist}, {Title})."
        )

    data = load_parser_config()
    if any(p.get("value") == cleaned_value for p in data["presets"]):
        raise ValueError("A preset with this pattern already exists.")

    cleaned_label = (label or "").strip() or derive_preset_label(cleaned_value)
    data["presets"].append({"label": cleaned_label, "value": cleaned_value})
    _save_parser_config(data)
    return data


def delete_parser_preset(value: str) -> dict:
    """Remove a preset matching `value` from config.PARSER_PRESETS_PATH."""
    data = load_parser_config()
    original_count = len(data["presets"])
    data["presets"] = [p for p in data["presets"] if p.get("value") != value]
    if len(data["presets"]) == original_count:
        raise LookupError("Preset not found.")

    _save_parser_config(data)
    return data


def parse_with_pattern(filename: str, pattern: str) -> Dict[str, str]:
    """
    Parses metadata from a filename stem using a tokenized pattern (e.g. {Artist} - {Title}).
    The last token in the pattern is greedy to absorb any remaining text.
    Duplicate tokens (e.g. two {Artist}) are collected into a list.
    """
    if not filename or not pattern:
        return {}

    # 1. Isolate the stem
    stem = Path(filename).stem

    # Strip leading UUID prefix (e.g. from staging: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx_original.mp3")
    stem = re.sub(
        r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_", "", stem
    )

    # 2. Extract tokens from the pattern (e.g., ["Artist", "Title"])
    tokens = re.findall(r"\{(.*?)\}", pattern)
    if not tokens:
        return {}

    # 3. Build regex, disambiguating duplicate token names with a numeric suffix
    parts = re.split(r"\{.*?\}", pattern)
    escaped_parts = [_escape_literal(p) for p in parts]
    token_counts: Dict[str, int] = {}
    capture_names: List[str] = []  # regex group name for each token position

    regex_str = "^"
    for i, token_name in enumerate(tokens):
        regex_str += escaped_parts[i]
        is_last = i == len(tokens) - 1
        quantifier = ".+" if is_last else ".+?"

        if token_name.lower() == "ignore":
            regex_str += f"(?:{quantifier})"
            capture_names.append("")
        else:
            count = token_counts.get(token_name, 0)
            token_counts[token_name] = count + 1
            group_name = f"{token_name}_{count}" if count > 0 else token_name
            capture_names.append(group_name)
            regex_str += f"(?P<{group_name}>{quantifier})"

    regex_str += escaped_parts[-1] + "$"

    # 4. Attempt to match
    try:
        match = re.match(regex_str, stem)
    except re.error:
        return {}

    if not match:
        return {}

    # 5. Merge duplicate tokens — join with "; " so downstream splitters can handle them
    raw = {k: v.strip() for k, v in match.groupdict().items()}
    result: Dict[str, str] = {}
    for base_name, count in token_counts.items():
        if count == 1:
            result[base_name] = raw[base_name]
        else:
            values = [raw[base_name]] + [
                raw[f"{base_name}_{i}"] for i in range(1, count)
            ]
            result[base_name] = "; ".join(v for v in values if v)

    return result
