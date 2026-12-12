import argparse
import sys
import time


def main():
    parser = argparse.ArgumentParser(description="Remove floaters (small groups of splats alone in empty space) from a trained splat.ply, in place, with Splat Repair's detached test")
    parser.add_argument("--ply", required=True)
    parser.add_argument("--splat-repair", required=True, help="the Splat Repair folder (holds core/splatcore)")
    parser.add_argument("--max-share", type=float, default=0.05, help="leave the splat untouched if more than this share would go")
    args = parser.parse_args()

    sys.path.insert(0, args.splat_repair + "/core")
    from splatcore import cleanup
    from splatcore.io import load_ply, save_ply

    started = time.time()
    splats = load_ply(args.ply)
    junk = cleanup.analyse(splats, use_gpu=False).detached
    removed = int(junk.sum())
    share = removed / max(splats.n, 1)
    print(f"floaters found: {removed:,} of {splats.n:,} splats ({share * 100:.2f}%) in {time.time() - started:.0f} s")
    if share > args.max_share:
        print(f"WARNING: that is over the {args.max_share * 100:.0f}% safety limit, so real parts of the scene may be among them. The splat is left untouched.")
        return
    if removed:
        save_ply(args.ply, splats.take(~junk))
        print(f"removed them, {splats.n - removed:,} splats left")


if __name__ == "__main__":
    main()
