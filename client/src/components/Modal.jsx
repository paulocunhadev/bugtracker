// Modal genérico — extraído de App.jsx para quebrar o ciclo App↔SprintManage.
export default function Modal({ title, onClose, children }) {
  return (
    <div className="modal-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}