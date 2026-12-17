"""Stand-in for pandas in the Windows bundle (deploy/windows).

OR-Tools' CP-SAT module imports pandas only for its optional DataFrame helpers (new_int_var_series and the
like), which MABAT does not use. The real pandas is ~1,800 files; the IDF network's software transfer allows
1,000 in total. These names are enough for `import ortools.sat.python.cp_model`; using a helper fails loudly.
"""


class _Unavailable:
    def __init__(self, *args, **kwargs):
        raise RuntimeError("pandas is not part of the MABAT Windows bundle")


class Index(_Unavailable):
    pass


class Series(_Unavailable):
    pass


class DataFrame(_Unavailable):
    pass
