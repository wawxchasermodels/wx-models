import re
FSRE=re.compile(r"(^\W*(nfs|usfs|fs|fr|natl? forest|national forest|narl)\b|\b(nfs|usfs|fs|fr)\b.*\d|forest (svc|service) rd|^forest r(oa)?d\b.*\d|^forest rte|^\d+ fs\b)", re.I)
def fs_named(fn): return bool(fn) and bool(FSRE.search(fn))
def fs_main(fn):
    """main Forest Service road: a plain number of at most 4 digits with no spur suffix (spurs add -NNN, a space + digit, /NNN, a letter, or 5-7 digits)"""
    if not fs_named(fn): return False
    if re.search(r"\btrl|trail", fn, re.I): return False
    nums=re.findall(r"\d+", fn)
    if len(nums)!=1: return False
    if re.search(r"\d\s*[A-Za-z]\b", fn) and re.search(r"\d[A-Za-z]", fn): return False
    n=nums[0].lstrip("0") or "0"
    return len(n)<=4
