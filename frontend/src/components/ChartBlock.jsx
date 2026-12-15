import React, { useMemo, useRef, useState } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Bar, Line, Pie, Doughnut } from 'react-chartjs-2';
import { Download } from 'lucide-react';
import { BRAND } from '../config/brand.js';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler
);

const SOS_PALETTE = BRAND.chartPalette;

const CHART_TYPES = [
  { id: 'bar', label: 'Barras' },
  { id: 'horizontalBar', label: 'Horiz.' },
  { id: 'line', label: 'Línea' },
  { id: 'pie', label: 'Torta' },
  { id: 'doughnut', label: 'Dona' },
];

export function ChartBlock({ spec }) {
  const [chartType, setChartType] = useState(spec.type || 'bar');
  const chartRef = useRef(null);

  const isCircular = chartType === 'pie' || chartType === 'doughnut';
  const isHorizontal = chartType === 'horizontalBar';
  const unit = spec.unit ? ` ${spec.unit}` : '';

  const chartData = useMemo(() => {
    const labels = Array.isArray(spec.labels) ? spec.labels : [];
    const datasets = (Array.isArray(spec.datasets) ? spec.datasets : []).map((ds, idx) => {
      const baseColor = SOS_PALETTE[idx % SOS_PALETTE.length];
      if (isCircular || (spec.datasets?.length === 1 && (chartType === 'bar' || chartType === 'horizontalBar'))) {
        const bgColors = labels.map((_, i) => SOS_PALETTE[i % SOS_PALETTE.length]);
        return {
          label: ds.label || 'Valor',
          data: ds.data || [],
          backgroundColor: bgColors,
          borderColor: BRAND.isLight ? '#ffffff' : 'rgba(30, 19, 27, 0.9)',
          borderWidth: 1.5,
          borderRadius: isCircular ? 0 : 6,
        };
      }
      return {
        label: ds.label || `Serie ${idx + 1}`,
        data: ds.data || [],
        backgroundColor: chartType === 'line' ? `${baseColor}33` : baseColor,
        borderColor: baseColor,
        borderWidth: 2,
        tension: 0.3,
        fill: chartType === 'line',
        borderRadius: 6,
      };
    });

    return { labels, datasets };
  }, [spec, chartType, isCircular]);

  const options = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      indexAxis: isHorizontal ? 'y' : 'x',
      plugins: {
        legend: {
          display: isCircular || (spec.datasets?.length || 0) > 1,
          position: isCircular ? 'right' : 'top',
          labels: {
            color: BRAND.isLight ? '#242424' : '#f5f2f0',
            font: { family: BRAND.isLight ? 'Montserrat, Aptos, sans-serif' : 'Poppins, sans-serif', size: 11 },
          },
        },
        tooltip: {
          backgroundColor: BRAND.isLight ? 'rgba(36, 36, 36, 0.96)' : 'rgba(36, 22, 34, 0.95)',
          titleColor: BRAND.primaryHex,
          bodyColor: '#FFFFFF',
          borderColor: BRAND.isLight ? 'rgba(186, 68, 142, 0.55)' : 'rgba(225, 119, 38, 0.5)',
          borderWidth: 1,
          callbacks: {
            label: (ctx) => {
              const raw = isHorizontal ? ctx.parsed.x : isCircular ? ctx.parsed : ctx.parsed.y;
              const num = Number(raw || 0).toLocaleString('es-CO', { maximumFractionDigits: 2 });
              return ` ${ctx.dataset.label || ''}: ${num}${unit}`;
            },
          },
        },
      },
      scales: isCircular
        ? {}
        : {
            x: {
              ticks: { color: BRAND.isLight ? '#374151' : '#dfd6dd', font: { size: 11 } },
              grid: { color: BRAND.isLight ? 'rgba(36, 36, 36, 0.08)' : 'rgba(255, 255, 255, 0.06)' },
            },
            y: {
              ticks: { color: BRAND.isLight ? '#374151' : '#dfd6dd', font: { size: 11 } },
              grid: { color: BRAND.isLight ? 'rgba(36, 36, 36, 0.1)' : 'rgba(255, 255, 255, 0.08)' },
            },
          },
    }),
    [isHorizontal, isCircular, spec.datasets, unit]
  );

  function handleDownloadPng() {
    const chartInstance = chartRef.current;
    if (!chartInstance) return;
    const url = chartInstance.toBase64Image();
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(spec.title || 'grafica_sosia').replace(/[^a-zA-Z0-9_-]/g, '_')}.png`;
    a.click();
  }

  return (
    <div className="sos-viz-card">
      <div className="sos-viz-header">
        <div>
          <div className="sos-viz-title">📊 {spec.title || 'Gráfica Analítica'}</div>
          {spec.subtitle && <div className="sos-viz-sub">{spec.subtitle}</div>}
        </div>
        <div className="sos-viz-controls">
          {CHART_TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`sos-viz-btn ${chartType === t.id ? 'active' : ''}`}
              onClick={() => setChartType(t.id)}
            >
              {t.label}
            </button>
          ))}
          <button
            type="button"
            className="sos-viz-btn"
            onClick={handleDownloadPng}
            title="Descargar gráfica como imagen PNG"
          >
            <Download size={12} /> PNG
          </button>
        </div>
      </div>

      <div className="sos-chart-canvas-wrap">
        {chartType === 'line' && <Line ref={chartRef} data={chartData} options={options} />}
        {chartType === 'pie' && <Pie ref={chartRef} data={chartData} options={options} />}
        {chartType === 'doughnut' && <Doughnut ref={chartRef} data={chartData} options={options} />}
        {(chartType === 'bar' || chartType === 'horizontalBar') && (
          <Bar ref={chartRef} data={chartData} options={options} />
        )}
      </div>
    </div>
  );
}
