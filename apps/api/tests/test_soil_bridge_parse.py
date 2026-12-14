"""The soil-bridge parser must ignore the boot banner, not read it as a sample.

`SOIL,BOOT,...` carries the detected map plus the probe baud and slave the
sketch is running. It has the same comma layout as the legacy one-line sample,
so a parser that only counts fields would turn "baud=9600" into a nitrogen
value. The Pi imports the sketch's output, so this is checked here.
"""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))

from pi import sensors  # noqa: E402


@pytest.mark.parametrize(
    "line",
    [
        "SOIL,BOOT,map=npk,baud=9600,slave=1",
        "SOIL,BOOT,map=7in1,baud=9600,slave=1",
        # older sketch: no link fields
        "SOIL,BOOT,map=npk",
        "SOIL,SCAN,begin",
        "SOIL,SCAN,link,baud=9600,slave=1,fn=0x3,map=npk,n=36,p=104,k=110",
    ],
)
def test_banner_is_not_a_sample(line):
    assert sensors._parse_soil_line(line) is None


def test_legacy_sample_still_parses():
    values = sensors._parse_soil_line("SOIL,,,,,36,104,110")
    assert values is not None
    assert values["n"] == pytest.approx(36)
    assert values["moisture"] is None


def test_npk_block_marks_absent_channels():
    rows = [
        ("moisture", "no sensor"),
        ("temperature", "no sensor"),
        ("ec", "no sensor"),
        ("ph", "no sensor"),
        ("n", "36 mg/kg"),
        ("p", "104 mg/kg"),
        ("k", "110 mg/kg"),
    ]
    values = sensors._parse_soil_block(rows)
    assert values["n"] == pytest.approx(36.0)
    assert values["k"] == pytest.approx(110.0)
    assert values["moisture"] is None
    assert values["temperature"] is None
