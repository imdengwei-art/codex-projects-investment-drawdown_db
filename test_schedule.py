"""Run with python3 -m unittest after checking out gh-pages under site/."""
from datetime import date, timedelta
import unittest
from unittest.mock import patch

import fetch


class ScheduleTest(unittest.TestCase):
    day = date(2026, 12, 30)
    previous = day - timedelta(days=1)
    closed = ("url", [(previous.isoformat(), 100)])
    opened = ("url", [(day.isoformat(), 101)])

    @patch("fetch.download")
    def test_weekend(self, download):
        self.assertFalse(fetch.trading_day(date(2027, 1, 2)))
        download.assert_not_called()

    @patch("fetch.download")
    def test_no_bar(self, download):
        download.return_value = self.closed
        self.assertFalse(fetch.trading_day(self.day))
        self.assertEqual(download.call_count, 2)

    @patch("fetch.download")
    def test_second_provider_confirms(self, download):
        download.side_effect = [self.closed, self.opened]
        self.assertTrue(fetch.trading_day(self.day))

    @patch("fetch.time.sleep")
    @patch("fetch.download")
    def test_outage(self, download, sleep):
        download.side_effect = TimeoutError()
        with self.assertRaises(SystemExit):
            fetch.trading_day(self.day)
        self.assertEqual(download.call_count, 6)

    def test_close_dates(self):
        with patch.object(fetch, "end", self.day), patch.object(fetch, "yesterday", self.previous):
            for key in ("shanghai", "csi300", "hsi", "nikkei", "silver-td", "gold-main"):
                self.assertEqual(fetch.cutoff(key, fetch.assets[key]["source"]["provider"]), self.day)
            for key in ("sp500", "gold", "silver", "ftse", "wti", "usdjpy"):
                self.assertEqual(fetch.cutoff(key, fetch.assets[key]["source"]["provider"]), self.previous)
