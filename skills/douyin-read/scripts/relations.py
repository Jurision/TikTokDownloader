"""Read the authorized account only. Never persist a roster or mark notices read."""

import argparse
import json
import subprocess
from discover import HERE, local_environment


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "mode", choices=["counts", "following", "mutual", "following_only"]
    )
    parser.add_argument(
        "--full", action="store_true", help="Read to the server end or a safety bound"
    )
    parser.add_argument(
        "--check-roster",
        action="store_true",
        help="Also compare the IM friend directory",
    )
    parser.add_argument(
        "--list", action="store_true", help="Include names and remarks in local output"
    )
    parser.add_argument(
        "--name", help="Only return exact matches by nickname or remark"
    )
    args = parser.parse_args()
    if args.mode == "counts" and (
        args.full or args.list or args.name or args.check_roster
    ):
        parser.error("counts does not accept list options")
    if args.check_roster and not args.full:
        parser.error("--check-roster requires --full")
    if args.name is not None and not args.name.strip():
        parser.error("empty name")
    request = dict(
        mode=args.mode,
        full=args.full,
        checkRoster=args.check_roster,
        list=args.list or bool(args.name),
        name=args.name,
    )
    try:
        run = subprocess.run(
            ["node", "--no-warnings", str(HERE / "relations.mjs")],
            input=json.dumps(request).encode(),
            capture_output=True,
            timeout=310,
            env=local_environment(),
        )
        result = next(
            (
                json.loads(line[7:])
                for line in reversed(run.stdout.decode().splitlines())
                if line.startswith("RESULT ")
            ),
            {},
        )
    except (ValueError, OSError, subprocess.TimeoutExpired):
        raise SystemExit("Relation read failed. No browser fallback.")
    if run.returncode or not result.get("ok"):
        raise SystemExit("Relation read unavailable. Check the IM session and account.")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
