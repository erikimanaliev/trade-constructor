"""Группировки товаров: каждый код в одном классе, сжатая запись разворачивается обратно без потерь."""
import io
import json
import unittest
import zipfile

from classes import BEC, LALL, ORDER, goods, group, parse, squeeze, unctad, whole
from common import DATA, CheckError


class Classes(unittest.TestCase):
    def test_lists_do_not_overlap(self):
        for name, scheme in (("lall", LALL), ("bec", BEC)):
            codes = [c for v in scheme.values() for c in v.split()]
            self.assertEqual(len(codes), len(set(codes)), name)
        self.assertEqual(len([c for v in LALL.values() for c in v.split()]), 259)

    def test_unctad(self):
        for sitc, want in {"33300": "fuels", "68211": "ores", "28320": "ores", "22120": "food", "26310": "agri", "66720": "gold", "97101": "gold", "66711": "gold", "67210": "manuf", "78120": "manuf", "04110": "food", "931": "un"}.items():
            self.assertEqual(unctad(sitc), want, sitc)

    def test_refined_oil(self):
        got = group({"100190": "04120"}, {"100190": "111"})
        self.assertEqual((got["lall"]["271000"], got["unctad"]["271000"], got["bec"]["271000"]), ("rb2", "fuels", "fuel"))

    def test_squeeze(self):
        of = {"010121": "a", "010129": "a", "010210": "b", "020110": "b", "020230": "b"}
        self.assertEqual(squeeze(of, ["a", "b", "c"]), {"a": "0101", "b": "0102 02", "c": ""})

    def test_lost_code(self):
        """Из ключа выпала одна строка, телефоны 8517.12: раньше они молча уходили в прочее."""
        need = goods("2012")
        self.assertIn("851712", need)
        full = {k: "41" for k in need}
        whole("2012", group({k: "76411" for k in need}, full), need)
        del full["851712"]
        with self.assertRaisesRegex(CheckError, "bec: в ключе WITS нет кодов 851712, всего 1"):
            whole("2012", group({k: "76411" for k in need}, full), need)

    def test_two_answers(self):
        def archive(*rows):
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w") as z:
                z.writestr("key.csv", "\n".join(["HS,Name,BEC", *rows]))
            return out.getvalue()

        self.assertEqual(parse(archive("851712,Phones,41", "851712,Phones,41")), {"851712": "41"})
        with self.assertRaisesRegex(CheckError, "у кода 851712 два разных соответствия"):
            parse(archive("851712,Phones,41", "851712,Phones,62"))

    def test_published_file_is_whole(self):
        got = json.loads((DATA / "refs" / "classes.json").read_text(encoding="utf-8"))
        for year, schemes in got.items():
            whole(year, {name: {k: "" for k in goods(year) if any(k[:n] in heads for n in (2, 4, 6))} for name, v in schemes.items() for heads in [{h for x in v.values() for h in x.split()}]}, goods(year))

    def test_file(self):
        """Один код не попадает в два класса: ни сам, ни вместе со своей группой."""
        got = json.loads((DATA / "refs" / "classes.json").read_text(encoding="utf-8"))
        for year, schemes in got.items():
            self.assertEqual({k: list(v) for k, v in schemes.items()}, ORDER, year)
            for name, classes in schemes.items():
                heads = [h for v in classes.values() for h in v.split()]
                self.assertEqual(len(heads), len(set(heads)))
                short = set(heads)
                self.assertFalse([h for h in heads if any(h[:n] in short for n in (2, 4) if n < len(h))], f"{year} {name}")


if __name__ == "__main__":
    unittest.main()
