"""Check the repository foundation configuration without external dependencies."""

from pathlib import Path
import tomllib

ROOT = Path(__file__).resolve().parents[1]


def main() -> None:
    config = tomllib.loads((ROOT / ".codex/config.toml").read_text())
    assert config["agents"]["max_concurrent_threads_per_session"] >= 1
    assert config["agents"]["default_subagent_model"]
    for role in ("archi_qa", "archi_reviewer"):
        agent = tomllib.loads((ROOT / f".codex/agents/{role}.toml").read_text())
        assert agent["name"] == role
        assert agent["description"] and agent["developer_instructions"]
    for skill in ("archi-qa", "design-review"):
        text = (ROOT / f".codex/skills/{skill}/SKILL.md").read_text()
        assert text.startswith("---\n")
        assert f"name: {skill}\n" in text
        assert "description: " in text
    for path in ("README.md", "AGENTS.md", "DESIGN.md", "docs/architecture.md"):
        assert (ROOT / path).is_file()
    print("Foundation configuration OK")


if __name__ == "__main__":
    main()
