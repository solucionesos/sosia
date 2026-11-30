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

const SOS_PALETTE = [
  '#E17726', // Naranja SOS
  '#10b981', // Verde esmeralda
  '#3b82f6', // Azul
  '#f59e0b', // Ámbar
  '#a855f7', // Violeta
  '#ec4899', // Rosa
  '#14b8a6', // Turquesa
  '#f97316', // Naranja claro
  '#6366f1', // Índigo
  '#84cc16', // Lima
];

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
          borderColor: 'rgba(30, 19, 27, 0.9)',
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
            color: '#f5f2f0',
            font: { family: 'Poppins, sans-serif', size: 11 },
          },
        },
        tooltip: {
          backgroundColor: 'rgba(36, 22, 34, 0.95)',
          titleColor: '#E17726',
          bodyColor: '#FFFFFF',
          borderColor: 'rgba(225, 119, 38, 0.5)',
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
              ticks: { color: '#dfd6dd', font: { size: 11 } },
              grid: { color: 'rgba(255, 255, 255, 0.06)' },
            },
            y: {
              ticks: { color: '#dfd6dd', font: { size: 11 } },
              grid: { color: 'rgba(255, 255, 255, 0.08)' },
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
